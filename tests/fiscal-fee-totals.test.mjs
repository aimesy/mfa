import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildModel } from "../lib/model.js";
import { parseCsvObjects } from "../lib/csv.js";
import { fiscalFeeTotals, renderFiscalFeeTotals } from "../lib/fiscal-fee-totals.js";
const years=["2022-23","2023-24","2024-25","2025-26"];
const [fy0,fy1,fy2,fy3]=years;
const fig=(entity,fy,value,opt={})=>{
  const {program="Park fee", id=entity+fy+program, ...rest}=opt;
  return { id,entity,fy,program,value,primary:{
    _primary:true,measure:"total_fees_collected",entity_type:"city",county:"Sample",
    official_source_url:"https://city.example/annual.pdf",publication_type:"annual_fee_report_66006",
    land_use_scope:"residential", accounting_basis_source_read:"cash", gross_or_net_source_read:"gross",
    source_value_text:value===0?"$0.00":String(value??""),...rest }
  };
};
const n=(calc,fy,match="City · Cash · Gross · Residential")=>calc.series.find(r=>r.label===match)?.values.find(r=>r.fy===fy);
test("actual dollars stay separate from estimates, interest, other periods, and other bases",()=>{
  const z=fig("City of A",fy1,0),a=fig("City of A",fy0,1.23),
    b=fig("City of B",fy0,5.11),anchor=fig("City of C",fy2,9.33),
    unknown=fig("City of D",fy0,10,{accounting_basis_source_read:"",gross_or_net_source_read:"not_stated_in_source"}),
    county=fig("County of E",fy0,3.25,{entity_type:"county"}),
    int=fig("City of F",fy1,444,{measure:"interest_earned"}),
    x=fig("City of G","2024",10), net=fig("City of H",fy0,-10,{gross_or_net_source_read:"net_of_refunds",land_use_scope:"mixed"});
  const rows=[z,a,b,anchor,unknown,county,int,x,net];
  const v=fiscalFeeTotals(rows,{years,blocksEstimate:()=>false});
  assert.deepEqual(n(v,fy0),{fy:fy0,reported:634,estimated:null,combined:634,reportedCount:2,imputedCount:0});
  assert.deepEqual(n(v,fy1),{fy:fy1,reported:0,estimated:511,combined:511,reportedCount:1,imputedCount:1});
  assert.deepEqual(n(v,fy2),{fy:fy2,reported:933,estimated:0,combined:933,reportedCount:1,imputedCount:1});
  assert.deepEqual(n(v,fy3),{fy:fy3,reported:null,estimated:null,combined:null,reportedCount:0,imputedCount:0});
  assert.equal(n(v,fy0,"City · Basis not stated · Gross/net not stated · Residential").reported,1000);
  assert.equal(n(v,fy1,"City · Basis not stated · Gross/net not stated · Residential").estimated,null);
  assert.equal(n(v,fy0,"County · Cash · Gross · Residential").reported,325);
  assert.equal(n(v,fy0,"City · Cash · Net of refunds · Mixed").reported,-1000);
});
test("release-wide conflicting rows, same-issuer overlaps, hidden zero, and no-fee periods block carries",()=>{
  const donor=["Ambiguous","Hidden","Unknown","No fee","No overlap","Duplicate"].map(a=>fig("City of "+a,fy0,10));
  const target=[
    fig("City of Ambiguous",fy1,10,{gross_or_net_source_read:"net_of_refunds"}),
    fig("City of Hidden",fy1,0),
    fig("City of Unknown",fy1,null,{accounting_basis_source_read:"not_stated_in_source"}),
    fig("City of Duplicate",fy0,500,{id:"same-series-restatement"}),
    fig("City of Anchor",fy2,5),
    fig("City of Restatement",fy0,24,{measure_role:"secondary_restatement"}),
    fig("City of Aggregate",fy0,85,{program:"Grand total"}),
    fig("City of Only Ending Balance",fy0,100,{measure:"ending_balance"}),
    fig("City of Nonliteral zero",fy1,0,{source_value_text:"No fees"}),
    fig("City of Private",fy1,357,{publication_type:"pra_ledger_entries"})
  ];
  const shown=[...donor,...target.slice(3)];
  const v=fiscalFeeTotals(shown,{reference:[...donor,...target],years,blocksEstimate:(f,fy)=>f.entity==="City of No fee"&&fy===fy1});
  assert.equal(n(v,fy0).reported,5000); // five donors, one overlapping multi-program issuer excluded.
  assert.equal(n(v,fy1).reported,null);
  assert.equal(n(v,fy1).estimated,1000);
  assert.equal(n(v,fy1).imputedCount,1);
  assert.equal(n(v,fy2).estimated,null); // no recursive fill.
});
test("distinct programs at the same issuer count separately, editorial aliases do not",()=>{
  const park=fig("City of A",fy0,10), library=fig("City of A",fy0,20,{program:"Library fee"}),
    big=fig("City of A",fy0,234,{program:"Total citywide fees"}),
    other=fig("City of A",fy1,22,{program:"Library fee"}),
    a=fig("City of B",fy0,12,{program:"Road"}),
    renamed=fig("City of B",fy1,32,{program:"Streets"}),
    also=fig("City of B",fy1,45,{program:"Road"});
  const series={id:"City of B"+String.fromCharCode(10)+"Streets",names:["Road","Streets"]};
  for(const f of [a,renamed,also])f.fee=series;
  const rows=[park,library,big,other,a,renamed,also];
  const v=fiscalFeeTotals(rows,{years,blocksEstimate:()=>false});
  assert.equal(n(v,fy0).reported,4200);
  assert.equal(n(v,fy1).reported,2200);
  assert.equal(n(v,fy1).estimated,1000); // Same issuer has another real program, not a blocker.
  assert.equal(n(v,fy1).imputedCount,1); // Canonical renamed target is ambiguous, so no carry.
});
test("explicit-year filter allows the exact preceding approved period only, with no user-scope bypass",()=>{
  const old=fig("City of Out of scope",fy0,100),prior=fig("City of In scope",fy0,42), anchor=fig("City of In scope",fy2,8);
  const v=fiscalFeeTotals([],{reference:[old,prior,anchor],priorFigures:[prior],years:[fy1],blocksEstimate:()=>false});
  assert.deepEqual(v.years,[fy1]);
  assert.equal(n(v,fy1).reported,null);
  assert.equal(n(v,fy1).estimated,4200);
  const noBridge=fiscalFeeTotals([],{reference:[old,prior,anchor],priorFigures:[prior],years:[fy2],blocksEstimate:()=>false});
  assert.equal(noBridge.series.length,0);
});
test("the primary table puts exact dollars beside estimates and the plotted series uses separate dotted segments",()=>{
  class Node {
    constructor(tag){this.tag=tag;this.a={};this.c=[];this.dataset={};this.classList={toggle(){},contains(){return false;}};}
    setAttribute(k,v){this.a[k]=String(v);}
    removeAttribute(k){delete this.a[k];}
    append(...v){this.c.push(...v);}
    addEventListener(){}
    replaceChildren(...v){this.c=[...v];}
  }
  globalThis.Node=Node;
  globalThis.document={createElement:t=>new Node(t),createElementNS:(ns,t)=>new Node(t)};
  const a=fig("City of A",fy0,80),b=fig("City of B",fy1,22),c=fig("City of B",fy2,98);
  const tal=fiscalFeeTotals([a,b,c],{years,blocksEstimate:()=>false});
  const dom=renderFiscalFeeTotals(tal);
  function flatten(element) {
    const nodes=[];
    (function scan(node){if(node instanceof Node){nodes.push(node);node.c.forEach(scan);}})(element);
    return nodes;
  }
  const textFor=element=>flatten(element).map(n=>n.textContent).filter(Boolean);
  const nodes=flatten(dom);
  const strings=textFor(dom);
  const reported=fiscalFeeTotals([a,b,c],{years});
  for (const [state,expected] of Object.entries({
    checking:"Checking documented reporting gaps.",
    unavailable:"Estimate checks unavailable; reported totals are unaffected.",
    filtered:"Estimates are off for source and arithmetic filters.",
    checked:"No missing amounts qualify for an estimate in this scope.",
  })) {
    const panel=renderFiscalFeeTotals(reported,{estimateStatus:state});
    assert.ok(textFor(panel).includes(expected),state);
    assert.ok(textFor(panel).includes("$80.00"),state);
    assert.ok(!flatten(panel).some(n=>n.a.class==="fiscal-estimate"),state);
  }
  assert.equal(strings[0],"Fee collection totals by fiscal year");
  for(const value of ["$80.00","$22.00","$102.00","Not available"]) assert.ok(strings.includes(value),value);
  assert.ok(!nodes.some(n=>n.tag==="select"));
  assert.ok(nodes.some(n=>n.tag==="button"&&n.dataset.key==="stats-reporting-scope"&&n.a["aria-haspopup"]==="dialog"));
  assert.ok(nodes.some(n=>n.tag==="line"&&n.a.class==="fiscal-reported"));
  assert.ok(nodes.some(n=>n.tag==="line"&&n.a.class==="fiscal-estimate"));
  assert.ok(nodes.some(n=>n.tag==="circle"&&n.a.class==="fiscal-estimate"));
});
test("exact pinned release monetary scope and FY slots",{skip:!process.env.MFA_PROOF_COLLECTIONS},()=>{
  const {rows}=parseCsvObjects(readFileSync(process.env.MFA_PROOF_COLLECTIONS,"utf8"));
  const m=buildModel(rows);
  const v=fiscalFeeTotals(m.figures,{years}); // Production real fixtures; estimates separately require roster flags.
  assert.deepEqual(v.years,years);
  assert.ok(v.series.some(g=>g.label.includes("Basis not stated")&&g.values.some(r=>r.fy===fy3&&r.reported>0)));
  assert.ok(v.series.every(g=>g.values.every(r=>r.imputedCount===0&&r.reported===r.combined)));
  for(const fy of years) console.log(fy,JSON.stringify(v.series.filter(g=>g.label.startsWith("City ·")||g.label.includes(" · Cash ·")).flatMap(g=>g.values.filter(r=>r.fy===fy&&r.reportedCount>0)
    .map(r=>({scope:g.label,number:r.reportedCount,cents:r.reported})))));
  console.log("Excluded",v.excluded);
});
