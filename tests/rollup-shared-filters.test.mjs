import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { buildModel, comparePresent, matchesChoice, searchTerms, scopedFigureRollup, landUseTree, NONE } from "../lib/model.js";
import { captureSharedScope, applySharedScope, putSharedScope, decodeSharedScope, unsupportedSharedScope } from "../lib/shared-scope.js";

const row=(id,fy,land_use_scope,value_usd,fee_subcategory="land",primary=true,group=id)=>({
  source_id:id, record_id:id, figure_group_id:group, is_primary_in_figure_group:String(primary),
  receiving_entity:"City of Example", entity_type:"city", county:"Fixture",
  fee_namespace:"parks", fee_subcategory, fee_program:"Park Fund",
  source_value_text:String(value_usd), value_usd:String(value_usd),
  fiscal_year:fy, land_use_scope, physical_pdf_page:"1",
});
const model=buildModel([
  row("sfr","2023-24","single_family_residential",100),
  row("duplicate","2023-24","single_family_residential",100,"land",false,"sfr"),
  row("comm","2024-25","commercial_only_stated_in_source",250),
  row("mfr","2024-25","multifamily_residential",0),
  row("unknown","2024-25","not_split_in_source",90,"trails"),
  row("nodate","","mixed",50),
],[],[]);
const agency=model.entities[0];
const fee=model.fees[0];
assert.equal(agency.sum,490);
assert.equal(fee.sum,490);
assert.equal(scopedFigureRollup(agency),agency);
assert.equal(scopedFigureRollup(fee),fee);
assert.equal(scopedFigureRollup(agency,{fy:"2024-25",scope:"residential",cat:"parks/land"}).sum,0);
assert.equal(scopedFigureRollup(fee,{fy:"2024-25",scope:"residential",cat:"parks/land"}).figures[0].sourceId,"mfr");
assert.equal(scopedFigureRollup(agency,{fy:"2024-25",scope:"residential/single-family"}),null);
assert.equal(scopedFigureRollup(fee,{fy:"2023-24",scope:"nonresidential"}),null);
assert.equal(scopedFigureRollup(fee,{fy:"2024-25",scope:"unknown/not-split",cat:"parks/land"}),null);
assert.equal(scopedFigureRollup(fee,{fy:"2024-25",scope:"unknown/not-split",cat:"parks/trails"}).sum,90);
assert.equal(scopedFigureRollup(agency,{fy:NONE}).sum,50);
assert.equal(scopedFigureRollup(agency,{fy:"2023-24"}).sum,100);
assert.equal(scopedFigureRollup(agency,{fy:"2023-24"}).figures[0].primary.land_use_scope,"single_family_residential");
assert.equal(landUseTree([fee],f=>f.figures.map(fig=>fig.landUse)).find(x=>x.value==="residential").count,1);
assert.equal(comparePresent(0,null,-1),-1);
const app=readFileSync(new URL("../app.js",import.meta.url),"utf8");
const fn=(name,next)=>app.slice(app.indexOf("function "+name+"("),app.indexOf("function "+next+"("));
const ctx={model,scopedFigureRollup,districtTest:()=>null, releaseWhere:x=>[x,{}],matchesChoice,searchTerms,latestPrimary:f=>f.figures.at(-1).primary};
const entityMatches=runInNewContext(fn("entityMatches","entityRows")+";entityMatches",ctx);
const feeMatches=runInNewContext(fn("feeMatches","feeRows")+";feeMatches",ctx);
assert.equal(entityMatches({efy:"2024-25",escope:"residential",ecat:"parks/land"})[0].sum,0);
assert.equal(feeMatches({ffy:"2024-25",fscope:"residential",fcat:"parks/trails"}).length,0);
assert.equal(feeMatches({ffy:"2024-25",fscope:"nonresidential",fcat:"parks"})[0].sum,250);
const state={filters:{fy:"2024-25",scope:"residential/multifamily",cat:"parks/land"}};
const carried=captureSharedScope("stats",state,{});
for (const [view, fy, use] of [["entities","efy","escope"],["fees","ffy","fscope"]]) {
  assert.deepEqual(unsupportedSharedScope(view,carried),[]);
  applySharedScope(view,state,carried);
  assert.equal(state[fy],"2024-25");
  assert.equal(state[use],"residential/multifamily");
  assert.deepEqual(captureSharedScope(view,state,carried),carried);
}
const params=new URLSearchParams(); putSharedScope(carried,(k,v)=>params.set(k,v));
assert.deepEqual(decodeSharedScope(params),carried);
console.log("Rollup budget boundaries, same-figure filters, raw evidence, grouped counts, and cross-tab state passed.");
