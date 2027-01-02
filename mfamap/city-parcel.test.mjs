import {test} from "node:test";
import assert from "node:assert/strict";
import {cityParcel,validateParcelShape,strictCover,strictPoint,PARCEL_SOURCES} from "./city-parcel.mjs";
const box=(a,b,c,d)=>({rings:[[[a,b],[a,d],[c,d],[c,b],[a,b]]]});
const parcel=box(-117.2,32.7,-117.199,32.701),zone=box(-117.21,32.69,-117.19,32.71);
const sdAttrs={APN:"6381901100",APN_8:"63819011",SITUS_JURIS:"SD",OVERLAY_JURIS:"SD"};
const cityAttrs={Name:"SAN DIEGO",CODE:"SD",OBJECTID:54};
const zoneAttrs={ZONE_NAME:"RM-1-1",ORDNUM:"O-20774",IMP_DATE:1513123200000,OBJECTID:1};
const packet=(features,geometry=true)=>({...geometry?{geometryType:"esriGeometryPolygon",spatialReference:{wkid:4326}}:{},features});
const feature=(attributes,geometry)=>({attributes,...geometry?{geometry}:{}});
const reply=x=>new Response(JSON.stringify(x));
function mock(overrides={}){
 const queries=[];
 const fetcher=async(url,opts)=>{
  const q=Object.fromEntries(opts.body);
  queries.push([url,q]);
  assert.equal(opts.method,"POST");assert.equal(opts.credentials,"omit");
  assert.equal(q.resultRecordCount,"4");
  assert.ok(!/owner|address/i.test(q.outFields));
  if(url.includes("/MapServer/4/query")){
   const key=q.where==="1=1"?"point":"apn";
   return reply(overrides[key]??packet([feature(sdAttrs,parcel)]));
  }
  if(url.includes("/MapServer/7/query")){
   assert.equal(q.spatialRel,"esriSpatialRelWithin");assert.equal(q.returnGeometry,"false");
   return reply(overrides.city??packet([feature(cityAttrs)],false));
  }
  if(url.includes("/MapServer/27/query"))return reply(overrides.zone??packet([feature(zoneAttrs,zone)]));
  throw Error("Unexpected service");
 };
 return {fetcher,queries};
}
test("strict geometry: interior/full cover only, exact touch, splits and holes withheld",()=>{
 const p=validateParcelShape(parcel),z=validateParcelShape(zone);
 assert.equal(strictPoint(p,[-117.1995,32.7005]),true);
 assert.equal(strictPoint(p,[-117.2,32.7005]),false);
 assert.equal(strictCover(p,z),true);
 assert.equal(strictCover(p,validateParcelShape(parcel)),false);
 assert.equal(strictCover(p,validateParcelShape(box(-117.21,32.69,-117.1995,32.71))),false);
 const cut=box(-117.21,32.69,-117.19,32.71);cut.rings.push(box(-117.1999,32.7001,-117.1998,32.7002).rings[0]);assert.equal(strictCover(p,validateParcelShape(cut)),false);
 assert.throws(()=>validateParcelShape({rings:[[[0,0],[1,1],[1,0],[0,1],[0,0]]]}));
});
test("exact point/APN and whole city with verified zone, no owner or fire rate",async()=>{
 const {fetcher,queries}=mock();const a=await cityParcel("san-diego",{point:[-117.1995,32.7005]},{fetcher});
 assert.equal(a.status,"confirmed");assert.equal(a.apn,sdAttrs.APN);assert.equal(a.zoning.kind,"whole");assert.equal(a.fireRate,null);assert.deepEqual(a.feature.properties,{});
 assert.equal(queries.length,4);assert.equal(queries[1][1].where,"APN = '6381901100'");
 const b=await cityParcel("san-diego",{apn:"6381901100"},{fetcher});assert.equal(b.status,"confirmed");
});
test("no ambiguity, geometry mismatch, missing city, wrong jurisdiction or unverified parcel",async()=>{
 const run=async(o,point=[-117.1995,32.7005])=>cityParcel("san-diego",{point},{fetcher:mock(o).fetcher});
 assert.equal((await run({point:packet([feature(sdAttrs,parcel),feature(sdAttrs,parcel)])})).status,"ambiguous");
 assert.equal((await run({point:packet([])})).status,"missing");
 assert.equal((await run({},[-117.2,32.7005])).status,"edge");
 assert.equal((await run({apn:packet([feature(sdAttrs,zone)])})).status,"mismatch");
 assert.equal((await run({apn:packet([feature({...sdAttrs,OVERLAY_JURIS:"OTHER"},parcel)])})).status,"mismatch");
 assert.equal((await run({city:packet([],false)})).status,"city-unconfirmed");
 assert.equal((await run({point:packet([feature({...sdAttrs,SITUS_JURIS:"X"},parcel)]),apn:packet([feature({...sdAttrs,SITUS_JURIS:"X"},parcel)])})).status,"city-unconfirmed");
 await assert.rejects(()=>run({point:{...packet([]),exceededTransferLimit:true}}));
 await assert.rejects(()=>cityParcel("san-diego",{apn:"63819011"},{fetcher:mock().fetcher}));
 await assert.rejects(()=>cityParcel("san-diego",{apn:"' OR 1=1"},{fetcher:mock().fetcher}));
 await assert.rejects(()=>cityParcel("san-diego",{apn:sdAttrs.APN},{fetcher:()=>Promise.reject(Error("network"))}));
});
test("parcel independent of unknown or split zoning; do not assign nearest or default zone",async()=>{
 const run=o=>cityParcel("san-diego",{apn:sdAttrs.APN},{fetcher:mock(o).fetcher});
 for(const z of [packet([feature(zoneAttrs,parcel)]),packet([feature(zoneAttrs,zone),feature({...zoneAttrs,ZONE_NAME:"RS-1-7"},zone)])]){
  const x=await run({zone:z});assert.equal(x.status,"confirmed");assert.equal(x.zoning.kind,"context");assert.equal(x.fireRate,null);
 }
 const x=await run({zone:{error:{code:500}}});assert.equal(x.status,"confirmed");assert.equal(x.zoning.kind,"unknown");
});
