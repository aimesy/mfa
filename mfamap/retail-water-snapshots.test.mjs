import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {RETAIL_SNAPSHOTS,RETAIL_SOURCE_KIND,validateRetailSnapshot,verifyRetailSnapshot,registerRetailSnapshot} from './retail-water-snapshots.mjs';
import {registerWaterSnapshot,verifyWaterSnapshot,WATER_SNAPSHOTS} from './water-service-snapshots.mjs';
const read=name=>new Uint8Array(readFileSync(new URL(name,import.meta.url)));
const overlap=read('retail-water-place-overlaps.json'),parse=b=>JSON.parse(new TextDecoder().decode(b));
const fixture=()=>{const sources=new Map(),layers=new Map();return {getSource:id=>sources.get(id),getLayer:id=>layers.get(id),addSource:(id,s)=>sources.set(id,s),addLayer:l=>layers.set(l.id,l),removeSource:id=>sources.delete(id),removeLayer:id=>layers.delete(id)};};
test('two independent regional retail source proofs preserve exact OID/attributes, overlap and immutable registration',async()=>{
  assert.deepEqual(RETAIL_SNAPSHOTS.map(x=>x.objectId),[38,34]);assert.equal(RETAIL_SOURCE_KIND,'regional_published_retail_water_service_area');
  let n=0;
  for(const s of RETAIL_SNAPSHOTS){const raw=read(s.id+'.geojson'),proof=await verifyRetailSnapshot(s.id,raw,overlap);assert.equal(proof.source.source_kind,RETAIL_SOURCE_KIND);assert(!Object.hasOwn(proof.source,'pwsid'));assert.equal(proof.source.lastDataEdit,'2022-12-08');assert(Object.isFrozen(proof)&&Object.isFrozen(proof.places));n+=proof.places.length;const map=fixture();assert.equal(registerRetailSnapshot(map,proof),s.id);assert.equal(map.getLayer(s.id+'-outline').layout.visibility,'none');assert.throws(()=>registerWaterSnapshot(map,proof));assert.throws(()=>registerRetailSnapshot(fixture(),structuredClone(proof)));}
  assert.equal(n,22);
});
test('regional retail raw/overlap tampering and cross-class proofs fail closed',async()=>{
 const s=RETAIL_SNAPSHOTS[0],raw=read(s.id+'.geojson'),bad=new Uint8Array(raw);bad[0]^=1;await assert.rejects(verifyRetailSnapshot(s.id,bad,overlap));
 const bo=new Uint8Array(overlap);bo[0]^=1;await assert.rejects(verifyRetailSnapshot(s.id,raw,bo));
 const fc=parse(raw),o=parse(overlap);fc.features[0].properties.SA_NAME='OTHER';assert.throws(()=>validateRetailSnapshot(s.id,fc,o));
 const x=parse(overlap);x.overlays[0].source_kind='ddw';assert.throws(()=>validateRetailSnapshot(s.id,parse(raw),x));
 const ddw=WATER_SNAPSHOTS[0],p=await verifyWaterSnapshot(ddw.id,read(ddw.id+'.geojson'),read('water-service-place-overlaps.json'));assert.throws(()=>registerRetailSnapshot(fixture(),p));await assert.rejects(verifyRetailSnapshot(ddw.id,raw,overlap));
});
