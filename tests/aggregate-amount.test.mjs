import assert from "node:assert/strict";
import fs from "node:fs";
import {buildModel, comparePresent, reportedPrimaryAmount, sumReportedFigures, sumReportedGroups, entityMatrix} from "../lib/model.js";
import {parseCsvObjects} from "../lib/csv.js";
const row=(id,value,primary="true")=>({record_id:id,value_usd:value,receiving_entity:"Example city",fee_program:id,fiscal_year:"2024-25",is_primary_in_figure_group:primary});
const m=buildModel([row("missing",""),row("zero","0"),row("credit","-10"),row("positive","10")],[],[]);
const amounts=Object.fromEntries(m.fees.map(f=>[f.label,reportedPrimaryAmount(f)]));
assert.deepEqual(amounts,{missing:null,zero:0,credit:-10,positive:10});
assert.equal(reportedPrimaryAmount({sum:0,figures:[{primary:{_primary:false},value:5}]}),null);
for(const sign of [1,-1]) {
 const ordered=Object.values(amounts).sort((a,b)=>comparePresent(a,b,sign));
 assert.deepEqual(ordered,sign===1?[-10,0,10,null]:[10,0,-10,null]);
}
if(process.env.MFA_VERIFIED_FEES) {
 const {rows}=parseCsvObjects(fs.readFileSync(process.env.MFA_VERIFIED_FEES,"utf8"));
 const live=buildModel(rows,[],[]);
 const counts={missing:0,zero:0,present:0};
 for(const fee of live.fees) {
   const v=reportedPrimaryAmount(fee);
   assert.equal(v,fee.figures.some(f=>f.primary._primary&&Number.isFinite(f.value))?fee.sum:null);
   counts[v===null?"missing":v===0?"zero":"present"]++;
 }
 assert.ok(counts.zero>0 && counts.present>0);
 console.log("Verified release fee aggregate groups:",counts);
}
console.log("Missing all-primary aggregate values remain null; reported zero remains zero.");

const absent=m.fees.find(f=>f.label==="missing"), reported=m.fees.find(f=>f.label==="zero");
const split=[{primary:{_primary:false},value:1500}];
assert.equal(sumReportedGroups([]),null);
assert.equal(sumReportedGroups([absent]),null);
assert.equal(sumReportedGroups([absent,reported]),0);
assert.equal(sumReportedGroups(m.fees),0);
assert.equal(sumReportedFigures(split),null);
assert.equal(sumReportedFigures(absent.figures),null);
assert.equal(sumReportedFigures([...absent.figures,...reported.figures]),0);
assert.equal(sumReportedFigures(m.figures),0);
const only=buildModel([row('missing','')],[],[]);
assert.equal(entityMatrix(only.entityByName.get('Example city')).totals[0].sum,null);
