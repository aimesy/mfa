import assert from "node:assert/strict";
import { figureLandUse, landUseFilterLabel, landUseParam, landUseTree, matchesLandUse, filterFigures } from "../lib/model.js";
import { initialSelection, selectionToRaw } from "../lib/filter-box.js";
import { filterSchedules, scheduleLandUseTag, scheduleLandUseParam } from "../lib/schedules.js";
import { captureSharedScope, applySharedScope, decodeSharedScope } from "../lib/shared-scope.js";
import { assessedLandUseTag } from "../lib/fee-assessment-summary.js";

const figure = (code) => {
  const primary = {land_use_scope:code};
  return {primary,landUse:figureLandUse(primary)};
};
const a = [
  figure("Single-Family Dwelling (Affordable)"), figure("Multi-Family Dwelling"),
  figure("residential_only_stated_in_source"), figure("Commercial/Retail"),
  figure("Heavy Industrial"), figure("Residential and commercial/industrial development; combined account"),
  figure("new development; payer land-use allocation unprinted"), figure("not_split_in_source"),figure(""),
];
assert.equal(figureLandUse({land_use_scope:"Residential development: single-family and multi-family"}),"residential/unspecified");
assert.equal(figureLandUse({land_use_scope:"All new development",land_use_basis:"lists residential rates"}),"unknown/unspecified");
assert.equal(figureLandUse({land_use_scope:"mixed_or_unallocated"}),"unknown/unspecified");
assert.equal(figureLandUse({land_use_scope:"Non-Profit Education"}),"nonresidential/other");
assert.deepEqual(filterFigures(a,{scope:"residential"}),a.slice(0,3));
assert.deepEqual(filterFigures(a,{scope:"residential/single-family"}),[a[0]]);
assert.deepEqual(filterFigures(a,{scope:"residential/single-family|nonresidential/commercial"}),[a[0],a[3]]);
assert.deepEqual(filterFigures(a,{scope:"nonresidential"}),a.slice(3,5));
assert.deepEqual(filterFigures(a,{scope:"mixed"}),[a[5]]);
assert.deepEqual(filterFigures(a,{scope:"unknown"}),a.slice(6));
assert.deepEqual(filterFigures(a,{scope:"not_split"}),[a[7]]);
assert.deepEqual(filterFigures(a,{scope:"__none"}),[a[8]]);
assert.equal(a[0].primary.land_use_scope,"Single-Family Dwelling (Affordable)");
assert.equal(landUseParam("residential/single-family"),"residential/single-family");
assert.equal(landUseParam("residential/industrial"),"");
assert.equal(landUseParam("commercial"),"nonresidential/commercial");
assert.equal(landUseFilterLabel("nonresidential"),"Non-residential");

const resSingle = "residential/single-family";
const opts = landUseTree([a[0]], f=>f.landUse, resSingle,{supported:a});
assert.deepEqual(opts[0].children.map(x=>[x.label,x.count]),[["Single family",1],["Multifamily",0],["Residential subtype not specified",0]]);
const spec={tree:true,preserveParentSelection:true};
const only=landUseTree([a[0]],f=>f.landUse);
const leaf = new Set([resSingle]);
assert.deepEqual(initialSelection(spec,only,"residential"),leaf);
assert.equal(selectionToRaw(spec,only,leaf,{raw:resSingle,wholeGroups:new Set()}),resSingle);
assert.equal(selectionToRaw(spec,only,leaf,{raw:"residential",wholeGroups:new Set(["residential"])}),"residential");
assert.equal(selectionToRaw({},only,leaf,{raw:resSingle}),"residential","Category behavior does not change.");

const types=["residential_single_family","residential_multifamily","commercial","industrial","mixed_use_unallocated","unknown",""];
const schedules=types.map(land_use_class=>({land_use_class,land_use_as_printed:"Original source wording",entity_type:"city"}));
assert.equal(scheduleLandUseTag(schedules[0]),resSingle);
assert.deepEqual(filterSchedules(schedules,{scope:resSingle}),[schedules[0]]);
assert.deepEqual(filterSchedules(schedules,{scope:"nonresidential"}),schedules.slice(2,4));
assert.deepEqual(filterSchedules(schedules,{scope:"not_split"}),schedules.slice(5));
assert.equal(scheduleLandUseParam("not_split"),"unknown");
assert.equal(schedules[0].land_use_as_printed,"Original source wording");
assert.equal(assessedLandUseTag({parent:"residential",tag:"single-family-dwelling"}),resSingle);
assert.equal(assessedLandUseTag({parent:"unknown",tag:"single-family-dwelling"}),"unknown/unspecified");
assert.equal(matchesLandUse(resSingle,assessedLandUseTag({parent:"residential",tag:"multifamily"})),false);

const state={filters:{scope:resSingle},sc:{},permits:{}};
const shared=captureSharedScope("figures",state,{});
assert.equal(shared.scope,resSingle);
applySharedScope("schedules",state,shared);
assert.equal(state.sc.scope,resSingle);
applySharedScope("stats",state,shared);
assert.equal(state.filters.scope,resSingle);
assert.equal(decodeSharedScope(new URLSearchParams("shared_scope="+encodeURIComponent(resSingle))).scope,resSingle);
console.log("Land-use Category tree: exact leaf, whole parent, untouched originals, retained shared scope and distinct evidence measures.");
