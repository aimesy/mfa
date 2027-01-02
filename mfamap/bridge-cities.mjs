import assert from "node:assert/strict";
import {createHash} from "node:crypto";
const digest=x=>createHash("sha256").update(x).digest("hex");
// Derived from the exact source-reviewed fixture; no local source paths or
// workbook/private parcel content. Existing pinned county partitions only.
export const BRIDGE_SHA256="e4d3ae1e11dbcdf2a4fb067cfce2abc079619752d4f7a8001d8ebf51d28f8586";
export function buildBridgeCities(raw,index,readPartition){
 assert.equal(digest(raw),BRIDGE_SHA256);
 const bridge=JSON.parse(raw);
 assert.equal(bridge.review_source_fixture_sha256,"428452563cafdf9239a0b2b34b45815c8cdc94f1aa18e3bb06797dc6830b462c");
 assert.equal(bridge.schema_version,1);
 assert.equal(Object.keys(bridge.cities).length,6);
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
