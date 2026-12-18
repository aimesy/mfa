import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { buildModel } from "../lib/model.js";
import { parseCsvObjects } from "../lib/csv.js";
import { figureDistributions, reportedProgramTotals, compareSummaryRows } from "../lib/fee-summary.js";

function fig(id, entity, value, p={}) {
  return { id, entity, value, fy: "2023-24", program: "Street fee", primary: {
    _primary: true, measure: "total_fees_collected", entity_type: "city",
    accounting_basis_source_read: "cash", gross_or_net_source_read: "gross", ...p,
  }};
}
test("one printed primary per figure; numeric zeros present and missing absent", () => {
  const rows = [fig("1","A",0),fig("2","B",20),fig("3","C",null),
    fig("4","C",999,{_primary:false}), {...fig("5","D",999),fy:"2023"},
    {...fig("6","E",999),fy:"2023-25"}, fig("7","E",1000),fig("7","E",1000),
    fig("8","F",200,{measure:"interest_earned"}),fig("9","G",30,{accounting_basis_source_read:"modified_accrual"})];
  const groups = figureDistributions(rows,"total_fees_collected","type");
  const actual = groups.find(r => r.basis === "Cash");
  assert.deepEqual([actual.n,actual.missing,actual.printedZero,actual.mean,actual.median,actual.min,actual.max,actual.agencies],
    [2,1,1,1000,1000,0,2000,3]);
  assert.equal(groups.length,2);
});
test("sums do not mix program, entity-type, undefined unit, or source overlap hidden by filter", () => {
  const a = fig("a","A",9), b = fig("b","B",21), c = fig("c","C",0), d = fig("d","D",null);
  const other = [fig("a2","A",29), fig("e","E",60,{measure:"total_revenue"}), fig("f","F",10,{accounting_basis_source_read:""}),
    {...fig("g","G",100),program:"Total city fees"}, fig("h","H",55,{gross_or_net_source_read:"net_of_refunds"}),
    fig("i","I",80,{entity_type:"county"})];
  const result = reportedProgramTotals([a,b,c,d,...other.slice(1)],[a,b,c,d,...other]);
  assert.equal(result.excluded,4);
  assert.equal(result.rows.length,3);
  const row = result.rows.find(r => r.type === "City" && r.gross === "Gross");
  assert.deepEqual([row.n,row.sum,row.mean,row.median],[2,2100,1050,1050]);
});
test("missing sorts last both ways and ranks true zero", () => {
  const rows = [{id:"a",sum:null},{id:"b",sum:0},{id:"c",sum:1},{id:"d",sum:-1}];
  for (const [dir, expected] of [["ascending","dbca"],["descending","cbda"]]) {
    assert.equal([...rows].sort((x,y) => compareSummaryRows(x,y,"sum",dir)).map(x=>x.id).join(""),expected);
  }
});
test("optional exact released source oracle", { skip: !process.env.MFA_EXACT_FIGURES }, () => {
  const {rows} = parseCsvObjects(readFileSync(process.env.MFA_EXACT_FIGURES,"utf8"));
  const model = buildModel(rows);
  const recent = model.figures.filter(f => /^\d{4}-\d{2}$/.test(f.fy) && f.fy >= "2022-23");
  const measures = new Set(recent.map(f => f.primary.measure));
  assert.ok(measures.has("total_fees_collected"));
  const dist = figureDistributions(recent,"total_fees_collected");
  const sums = reportedProgramTotals(recent,model.figures);
  assert.ok(dist.length > 10);
  assert.ok(dist.reduce((n,r)=>n+r.n,0) > 500);
  assert.ok(dist.every(r=>r.fy >= "2022-23" && r.n+r.missing>0));
  const compared = sums.rows.reduce((n,r)=>n+r.n,0);
  assert.ok(compared > 0);
  assert.ok(compared+sums.excluded <= dist.reduce((n,r)=>n+r.n+r.missing,0));
  console.log("Pinned release:", {figures:model.figures.length, distributionGroups:dist.length, comparableGroups:sums.rows.length, compared, excluded:sums.excluded});
});
