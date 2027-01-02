import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {lookupMunicipalContext,verifiedJSON} from "./municipal-context.mjs";
const base=new URL("./municipal-assets/",import.meta.url);
const raw=await readFile(new URL("municipal-context-index.json",base));
const index=await verifiedJSON(raw,"6a31a1ce816b1e4bb3f37125523673a50d18acccf276ac174019410b540b3346",35215);
const fixtures=JSON.parse(await readFile(new URL("./municipal-point-fixtures.json",import.meta.url)));
const disk=async n=>readFile(new URL(n,base));
test("all 58 exact county partitions and 483 unique incorporated places",async()=>{
 const ids=new Set();let max=0;
 for(const c of index.counties){
  const b=await disk(c.asset.file);
  const r=await verifiedJSON(b,c.asset.sha256,c.asset.bytes);
  assert.equal(r.county.geoid,c.geoid);
  assert.equal(r.cities.length,c.city_candidate_count);
  assert.equal(r.county.geometry.type==="Polygon"||r.county.geometry.type==="MultiPolygon",true);
  for(const p of r.cities)ids.add(p.geoid);
  max=Math.max(max,b.byteLength);
 }
 assert.equal(ids.size,483);
 assert(max<25*1024**2);
});
for(const x of fixtures)test(x.name,async()=>{
 let requests=0;
 const r=await lookupMunicipalContext(index,x.point,async n=>{requests++;return disk(n)});
 console.log(JSON.stringify({test:x.name,result:r.status,city:r.city?.geoid,county:r.county?.geoid,requests}));
 assert.equal(r.status,x.status??"context");
 if("city" in x)assert.equal(r.city?.geoid??null,x.city);
 if("county" in x)assert.equal(r.county?.geoid??null,x.county);
 assert.equal(r.cost,null);assert.equal(r.actual_assessment,null);
 for(const entity of [r.city,r.county].filter(Boolean)){assert(entity.bbox.length===4);assert(["Polygon","MultiPolygon"].includes(entity.geometry.type));}
 if(r.status==="boundary")assert.equal(r.city,null);
 // Our actual point corpus should require few county assets, not a statewide bulk load.
 assert(requests<=4);
});
test("unverified and invalid inputs withhold context",async()=>{
 const p=fixtures[0].point;
 const bad=await lookupMunicipalContext(index,p,async n=>{const r=await disk(n);r[0]^=4;return r});
 assert.equal(bad.status,"unverified");assert.equal(bad.city,null);assert.equal(bad.cost,null);
 assert.equal((await lookupMunicipalContext(index,[NaN,39],disk)).status,"invalid");
 await assert.rejects(verifiedJSON(raw,"0".repeat(64),raw.length),/SHA mismatch/);
});
