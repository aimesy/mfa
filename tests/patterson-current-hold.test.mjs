import assert from "node:assert/strict";
import {scheduleCoverage,scheduleCoverageStatus} from "../lib/schedules.js";

// This fixture exercises current-marker logic, not actual rate amounts.
// Source IDs, physical pages, adoption and issuer match the verified hold.
const source = {
  agency:"City of Patterson", agency_as_printed:"City of Patterson", county:"Stanislaus", entity_type:"city",
  fee_program:"Impact fee fixture", purpose_category:"parks", normalized_fee_type:"development_impact_fee",
  basis:"per_square_foot", review_status:"verified", rate_status:"adopted", rate:"1",
  source_id:"patterson-2b131a0facd2",
  source_sha256:"2b131a0facd2d6e6d28bf6433a6c3879aa445f62f9298aae4a52c37ee72d153b",
  official_source_url:"https://www.pattersonca.gov/DocumentCenter/View/12594/RESIDENTIAL-COMMER-INDUST-OTHER-DEVELOPMENT-FEE-SCHEDULE---UPDATED-2024-2025-FINAL-PDF",
  adopting_instrument:"Resolution 2024-59", effective_date:"2025-12-15", end_date:"",
  date_as_printed:"Effective December 15, 2025",
};
const heldRows = Array.from({length:17},(_,i)=>{
  const page=i<6?"2":"4", n=String(i+1).padStart(3,"0");
  return {...source,physical_pdf_page:page,schedule_row_id:source.source_id+"-p"+page+"-"+n};
});
const city={name:"City of Patterson",cls:"municipal",type:"city",county:"Stanislaus"};
const listing=(rows,day)=>({
  jurisdiction:source.agency,source_id:rows[0].source_id,source_sha256:rows[0].source_sha256,
  official_source_url:source.official_source_url,url:"https://www.pattersonca.gov/156/Residential-Commercial-Fee-Schedules",
  heading:"Fixture listing observation",capture_sha256:"e".repeat(64),
  observed_date:day,valid_through:day,schedule_row_ids:rows.map(x=>x.schedule_row_id),
});
const run=(rows,day,withListing=true)=>scheduleCoverage([city],rows,day,withListing?[listing(rows,day)]:[]).records[0];
for(const day of ["2026-02-04","2026-06-01","2026-12-23"]){
 const result=run(heldRows,day);
 assert.equal(result.rates,17);
 assert.equal(result.dated,0);
 assert.equal(scheduleCoverageStatus(result),"other");
 assert.equal(result.programEvidence.values().next().value.rows,17);
 assert.equal(result.programEvidence.values().next().value.currentRates,0);
 assert.equal(result.confirmations?.size || 0,0);
 assert.equal(run(heldRows,day,false).dated,0);
}
assert.equal(run(heldRows,"2026-02-03").dated,17);
// Do not extend the hold to unrelated documents, rows or authority.
for (const unrelated of [
  {...heldRows[0],source_sha256:"a".repeat(64)},
  {...heldRows[0],source_id:"different-document"},
  {...heldRows[0],schedule_row_id:"patterson-2b131a0facd2-p2-048"},
  {...heldRows[0],adopting_instrument:"Different resolution"},
  {...heldRows[0],effective_date:"2026-08-01"},
  {...heldRows[0],physical_pdf_page:"3"},
]){
 assert.equal(run([unrelated],"2026-12-23").dated,1);
}
console.log("Patterson exact court-hold current coverage regression passed.");
