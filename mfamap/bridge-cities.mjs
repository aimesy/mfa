import assert from "node:assert/strict";
import {createHash} from "node:crypto";
const digest=x=>createHash("sha256").update(x).digest("hex");
// Derived from the exact source-reviewed fixture; no local source paths or
// workbook/private parcel content. Existing pinned county partitions only.
export const BRIDGE_SHA256="e4d3ae1e11dbcdf2a4fb067cfce2abc079619752d4f7a8001d8ebf51d28f8586";
export const NEXT_BRIDGE_SHA256="c877aa8c9f09744446bc83f17e7a030a5c757e2d48efcb61e956b23e7e972f8d";
export const buildBridgeCities=(raw,index,readPartition)=>normalizeBridge(raw,index,readPartition,BRIDGE_SHA256,"428452563cafdf9239a0b2b34b45815c8cdc94f1aa18e3bb06797dc6830b462c",6);
export const buildNextBridgeCities=(raw,index,readPartition)=>normalizeBridge(raw,index,readPartition,NEXT_BRIDGE_SHA256,"1dc8450eb9ca04db49fcd02320ab9f784f4161b032249617ae6fabba888a1942",3);
export const THIRD_BRIDGE_SHA256="36d95c414ab3663b3b348cda0383d070ec18bd37807bcce1501d4667e10d0aca";
export const buildThirdBridgeCities=(raw,index,readPartition)=>normalizeBridge(raw,index,readPartition,THIRD_BRIDGE_SHA256,"e0104cacf7028ca9e63b9bce7914bc69ff2c3dee26952ccfc56580d9635748ff",5);
function normalizeBridge(raw,index,readPartition,expectedSHA,originalSHA,count){
 assert.equal(digest(raw),expectedSHA);
 const bridge=JSON.parse(raw);
 assert.equal(bridge.review_source_fixture_sha256,originalSHA);
 assert.equal(bridge.schema_version,1);
 assert.equal(Object.keys(bridge.cities).length,count);
 const seen=new Set();
 return Object.fromEntries(Object.entries(bridge.cities).map(([mode,s])=>{
  assert.match(mode,/^[a-z][a-z-]+$/);assert.match(s.geoid,/^06\d{5}$/);
  assert.equal(s.actual_assessment,null);
  const ref=s.geometry_context_ref,county=index.counties.find(c=>c.geoid===s.county_fips);
  assert.ok(county);assert.equal(county.asset.file,ref.file);assert.equal(county.asset.sha256,ref.sha256);assert.equal(ref.city_geoid,s.geoid);
  const bytes=readPartition(ref.file);assert.equal(digest(bytes),ref.sha256);assert.equal(bytes.length,county.asset.bytes);
  const partition=JSON.parse(bytes);assert.equal(partition.schema,1);assert.equal(partition.county.geoid,county.geoid);assert.equal(partition.cities.length,county.city_candidate_count);
  const matches=partition.cities.filter(c=>c.geoid===s.geoid);assert.equal(matches.length,1);
  const city=matches[0];assert.equal(city.primary_agency,s.agency);assert.deepEqual(city.census_intpt,ref.census_intpt);
  assert.ok(["Polygon","MultiPolygon"].includes(city.geometry.type));
  assert.equal(s.source_capture.actual,s.source_capture.expected);assert.equal(s.source_capture.exact,true);
  const feeNames=new Set();assert.ok(s.components.length>0);
  const sum=s.components.reduce((n,r)=>{
   assert.ok(Number.isSafeInteger(r.cents_per_dwelling_unit)&&r.cents_per_dwelling_unit>0);
   assert.equal(r.source_sha256,s.source_capture.expected);assert.equal(r.official_source_url,s.source_capture.url);assert.ok(Number.isSafeInteger(r.physical_pdf_page)&&r.physical_pdf_page>0&&r.printed_row);
   assert.equal(r.basis,"per_dwelling_unit");assert.equal(r.land_use_class,"residential_single_family");
   if(r.authority_url){assert.match(r.authority_url,/^https:\/\//);assert.match(r.authority_sha256,/^[a-f0-9]{64}$/);}
   if(r.authority_finance_url){assert.match(r.authority_finance_url,/^https:\/\//);assert.match(r.authority_finance_sha256,/^[a-f0-9]{64}$/);}
   assert.ok(!seen.has(r.schedule_row_id)&&!feeNames.has(r.name));seen.add(r.schedule_row_id);feeNames.add(r.name);
   return n+r.cents_per_dwelling_unit;
  },0);
  assert.equal(sum,s.subtotal_cents_per_unit);
  const {geometry_context_ref,county_fips,source_capture,...scenario}=s;
  scenario.geometry={name:city.name,geoid:city.geoid,inside_lnglat:city.census_intpt,outside_lnglat:[city.bbox[0]-.1,city.bbox[1]-.1],context_partition_sha256:ref.sha256,approximate_city_boundary_not_parcel_or_zoning:true};
  const boundary={type:"FeatureCollection",features:[{type:"Feature",properties:{GEOID:city.geoid},geometry:city.geometry}]};
  return [mode,{scenario,boundary}];
 }));
}
