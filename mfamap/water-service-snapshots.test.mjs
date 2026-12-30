import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {WATER_SNAPSHOTS,WATER_DISCLAIMER,WATER_OVERLAPS_SHA256,verifyWaterSnapshot,validateWaterSnapshot,registerWaterSnapshot} from "./water-service-snapshots.mjs";
const raw=s=>fs.readFileSync(new URL(s.id+".geojson",import.meta.url));
const overlaps=fs.readFileSync(new URL("water-service-place-overlaps.json",import.meta.url));
const clone=s=>JSON.parse(raw(s));
const ov=()=>JSON.parse(overlaps);
function fixture(failLayer=false){
  const sources=new Map(),layers=new Map();
  return {sources,layers,map:{getSource:id=>sources.get(id),getLayer:id=>layers.get(id),addSource:(id,d)=>sources.set(id,d),addLayer:l=>{layers.set(l.id,l);if(failLayer)throw Error("controlled layer failure");},removeSource:id=>sources.delete(id),removeLayer:id=>layers.delete(id)}};
}
test("exact one-hundred-sixty-three active, verified water-service snapshots and typed place rows",async()=>{
  assert.equal(WATER_SNAPSHOTS.length,163);
  assert.equal(new Set(WATER_SNAPSHOTS.map(s=>s.id)).size,163);
  assert.equal(WATER_OVERLAPS_SHA256.length,64);
  assert.match(WATER_DISCLAIMER,/^Selected verified drinking-water service-area records from the statewide dataset/);
  assert.match(WATER_DISCLAIMER,/not effective legal or current boundaries/);
  assert.match(WATER_DISCLAIMER,/approximately 100% geometric overlap.*Hemet city and East Hemet CDP.*does not establish full service/);
  for(const s of WATER_SNAPSHOTS){
    const p=await verifyWaterSnapshot(s.id,raw(s),overlaps);
    assert.equal(p.source,s); assert.equal(p.data.features[0].properties.system,s.pwsid);
    assert.equal(p.placeVintage,"ACS 2026 January 1, 2026");
    assert(Object.isFrozen(p)&&Object.isFrozen(p.source.bounds[0])&&Object.isFrozen(p.data.features[0].geometry.coordinates[0]));
    assert(p.places.every(r=>["21","25","43"].includes(r.lsadc)?r.place_kind==="incorporated municipality":r.lsadc==="57"&&r.place_kind.includes("not a municipality")));
    if(s.id.includes("point-reyes"))assert(p.places.every(r=>r.lsadc==="57"));
    if(s.id.includes("marin-ca2110002"))assert(p.places.some(r=>r.lsadc==="43"&&r.place_kind==="incorporated municipality"));
    if(s.precisionNote && !["CA2710017","CA3310022","CA2710020","CA4410014","CA5510009"].includes(s.pwsid))assert.match(s.precisionNote,/not interpret this outline at parcel scale/);
    if(s.pwsid==="CA3310022")assert.match(s.precisionNote,/separate Garner Valley and campground systems are not included/);
    if(s.pwsid==="CA2710017")assert.match(s.precisionNote,/not groundwater, wastewater or annexation territory/);
    if(s.pwsid==="CA4410014")assert(s.bytes===3798082 && s.precisionNote.includes("separate jurisdictional record not included"));
    if(s.pwsid==="CA3310021")assert(p.places.some(x=>x.name==="Riverside city"&&x.area_sqmi>0&&x.area_sqmi<.0001&&x.edge_contact_review));
    assert.equal(p.places.length===0,["CA3110017","CA3110029","CA2910010","CA3310052","CA3110035","CA2700773","CA2700771","CA5500363","CA3110044","CA0910012","CA3100029","CA3110043","CA3110042","CA1910025","CA3110124","CA0510012"].includes(s.pwsid));
    if(s.pwsid==="CA3310044")assert(p.places.some(x=>x.name==="Bloomington CDP"&&x.area_sqmi>0&&x.area_sqmi<.0001&&x.edge_contact_review));
    if(s.pwsid==="CA3310049")assert.equal(s.id,"water-western-ca3310049");
    if(s.pwsid==="CA3310076")assert.match(s.precisionNote,/not Rainbow Municipal Water District/);
    if(s.pwsid==="CA3310048")assert.match(s.precisionNote,/separate jurisdictional record and invalid Cove Community water polygon not substituted or merged/);
    if(s.id.startsWith("water-city-"))assert.match(s.precisionNote,/not the incorporated city jurisdiction or proof of citywide service or fee applicability/);
    if(s.pwsid==="CA1910067")assert.match(s.precisionNote,/LA County Waterworks districts/);
    if(s.pwsid==="CA3410001")assert.match(s.precisionNote,/separate from Sacramento city invalid raw main and SCWA records/);
    if(s.pwsid==="CA4810009")assert.match(s.precisionNote,/CA4810002 California Water Service Dixon separate/);
    if(s.pwsid==="CA4310020")assert.match(s.precisionNote,/no merger with NSJ\/Alviso/);
    if(s.pwsid==="CA4310019")assert.match(s.precisionNote,/no merger with EVG\/EDV\/COY/);
    if(s.pwsid==="CA3310007")assert.match(s.precisionNote,/separate from Coachella Valley WD I.D.8/);
    if(s.pwsid==="CA3110124")assert.match(s.precisionNote,/not Weimar or whole PCWA territory/);
    if(s.pwsid==="CA0510012")assert.match(s.precisionNote,/not unverified main EBMUD CA0110005, Oakland/);
    if(s.pwsid==="CA3910012")assert.match(s.precisionNote,/not separate California Water Service Stockton/);
    if(s.pwsid==="CA1910075")assert(p.places.some(x=>x.name==="Los Angeles city"&&x.area_sqmi>0&&x.area_sqmi<.0001&&x.edge_contact_review));
    if(s.pwsid==="CA2701515")assert(p.places.some(x=>x.name==="Prunedale CDP"&&x.area_sqmi>0&&x.area_sqmi<.001&&x.edge_contact_review));
    if(s.id.startsWith("water-tahoe-city-"))assert.match(s.precisionNote,/California Census geometries only; agency fee records do not establish applicability across systems/);
    if(s.pwsid==="CA3710008")assert.match(s.precisionNote,/distinct from 2019 provider district\/sewer outlines and withheld invalid 2026 county legal jurisdiction/);
  }
});
test("wrong IDs, invalid/unknown jurisdiction and changed source bytes fail closed",async()=>{
  const s=WATER_SNAPSHOTS[0],other=WATER_SNAPSHOTS[1];
  await assert.rejects(verifyWaterSnapshot("water-elsinore-ca3310012",raw(s),overlaps));
  await assert.rejects(verifyWaterSnapshot("north-marin-main",raw(s),overlaps));
  await assert.rejects(verifyWaterSnapshot(s.id,raw(other),overlaps));
  let tamper=raw(s);tamper[tamper.length-4]^=1;await assert.rejects(verifyWaterSnapshot(s.id,tamper,overlaps),/Unreviewed/);
  tamper=Buffer.from(overlaps);tamper[10]^=1;await assert.rejects(verifyWaterSnapshot(s.id,raw(s),tamper),/Unreviewed/);
  await assert.rejects(verifyWaterSnapshot(s.id,raw(s).subarray(0,20),overlaps));
});
test("copy before digest prevents caller mutating held evidence",async()=>{
  const s=WATER_SNAPSHOTS[0],bytes=raw(s),o=Buffer.from(overlaps),pending=verifyWaterSnapshot(s.id,bytes,o);
  bytes.fill(0);o.fill(0);
  const p=await pending;assert.deepEqual(p.data.features[0].geometry,clone(s).features[0].geometry);
});
test("structural identity and scope guards reject unverified, jurisdiction, malformed geometry and false place labels",()=>{
  const s=WATER_SNAPSHOTS[0];
  for(const fn of [
    d=>d.features[0].properties.VERIFIED_STATUS="Not Verified",
    d=>d.features[0].properties.BOUNDARY_TYPE="Jurisdictional",
    d=>d.features[0].properties.WATER_SYSTEM_NUMBER="WRONG",
    d=>d.features[0].properties.verified_name="private",
    d=>d.features[0].geometry.coordinates=[],
    d=>d.features[0].geometry.coordinates[0].pop(),
    d=>d.features[0].geometry.coordinates[0][1]=[180.1,33],
    d=>d.exceededTransferLimit=true]){
    const d=clone(s);fn(d);assert.throws(()=>validateWaterSnapshot(s.id,d,ov()),/Unexpected/);
  }
  const o=ov();o.overlays[0].places[0].place_kind="census-designated place (not a municipality)";assert.throws(()=>validateWaterSnapshot(s.id,clone(s),o),/Unexpected/);
  const w=ov();w.overlays[0].places[0].percent_system_area=101;assert.throws(()=>validateWaterSnapshot(s.id,clone(s),w),/Unexpected/);
});
test("only digest-verified proof can register, immutable and cloned per map, best-effort cleanup when removal succeeds",async()=>{
  const s=WATER_SNAPSHOTS[0],p=await verifyWaterSnapshot(s.id,raw(s),overlaps);
  assert.throws(()=>{p.data.features[0].geometry.coordinates=[];},TypeError);
  assert.throws(()=>{p.places[0].name="fake";},TypeError);
  const a=fixture(),b=fixture(),broken=fixture(true);
  assert.throws(()=>registerWaterSnapshot(a.map,structuredClone(p)),/Require verified/);
  assert.throws(()=>registerWaterSnapshot(broken.map,p),/controlled/);
  assert.equal(broken.sources.size,0);assert.equal(broken.layers.size,0);
  const id=registerWaterSnapshot(a.map,p);assert.equal(id,s.id);
  assert.equal(a.layers.get(id+"-outline").layout.visibility,"none");
  a.sources.get(id).data.features[0].geometry.coordinates=[];
  registerWaterSnapshot(b.map,p);assert.deepEqual(b.sources.get(id).data.features[0].geometry,clone(s).features[0].geometry);
  assert.throws(()=>registerWaterSnapshot(a.map,p),/already registered/);
});
