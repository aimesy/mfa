import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { buildModel, feeKey } from "../lib/model.js";
import { supportingEvidence } from "../lib/source-figures.js";

const program = "Regional fee";
const issuer = "County of Example", legacy = "Example County";
const entry = (source_id, agency = issuer) => ({
  source_id, receiving_entity:agency, source_sha256:"a".repeat(64), source_pdf:"file/" + source_id,
  official_source_url:"https://example.gov/" + source_id, physical_page_count:"3",
});
const row = (id, source_id = "one", agency = issuer) => ({
  ...entry(source_id, agency), source_jurisdiction:agency, record_id:id, figure_group_id:"group-" + id,
  physical_pdf_page:"2", outlined_figure_pdf:"marked.pdf", outlined_figure_sha256:"b".repeat(64),
  fiscal_year:"2016-17", fee_program:program, included_in_totals:false, value_usd:"17.50",
});
const first = row("first"), second = {...row("second"), fiscal_year:"2017-18", value_usd:"0"};
const old = {...row("old", "two", legacy), fee_program:"Road revenue"};
const all = values => ({[issuer]:{detail:"Separate reports.", rows:values}});
const docs = [entry("one"),entry("two",legacy)];
const model = buildModel([],docs);
const source = readFileSync(process.env.MFA_TEST_APP || new URL("../app.js", import.meta.url), "utf8");
const start = source.indexOf("function formerFeeEvidence("), end = source.indexOf("function renderFeePage(", start);
assert(start >= 0 && end > start);
assert.match(source.slice(end,end + 900), /showFormerFee\(target, back, state\.entity, state\.fee\)/);
const ctx = {
  model, feeKey, supportingEvidence,
  readCollectionScope:async () => all([first,second,old]),
  currentFee:() => null,
  state:{view:"fees", entity:issuer, fee:program},
  el:(tag, attrs, ...children) => ({tag,...attrs,children:children.flat()}),
  figuresHref:({f}) => "?f=" + f, entityHref:e => "?e=" + e, fmtFy:String, fmtUsd:String,
};
vm.runInNewContext(source.slice(start,end),ctx);
const {formerFeeEvidence:find, showFormerFee:show} = ctx;
assert.equal(find(model,all([first,second]),issuer,program).links.length,2);
assert.equal(find(model,all([old]),legacy,old.fee_program).name,issuer);
assert.equal(find(model,all([old]),issuer,old.fee_program).links[0].row,old);
assert.equal(find(model,all([old]),"Example",old.fee_program),null);
assert.equal(find(model,all([first]),issuer,"Regional"),null);
assert.equal(find(model,all([first]),"",program),null);
assert.equal(find(model,all([first]),issuer,""),null);
assert.equal(find(model,all([first,first]),issuer,program),null);
assert.equal(find(model,all([{...old,source_jurisdiction:"City of Example"}]),legacy,old.fee_program),null);
for (const change of [
  {included_in_totals:true}, {source_sha256:"c".repeat(64)}, {outlined_figure_sha256:"bad"},
  {official_source_url:"https://example.gov/else"}, {source_pdf:"other.pdf"}, {physical_pdf_page:"4"},
  {value_usd:"none"}, {source_id:"missing"},
]) assert.equal(find(model,all([first,{...second,...change}]),issuer,program),null);
const other = buildModel([],docs);
other.entityByName.set(legacy,{name:legacy});
assert.equal(find(other,all([old]),legacy,old.fee_program),null);
other.figureById.set(first.figure_group_id,{});
assert.equal(find(other,all([first]),issuer,program),null);
other.feeByKey.set(feeKey(issuer,program),{});
assert.equal(find(other,all([second]),issuer,program),null);

const makeTarget = () => ({isConnected:true, replaceChildren(...nodes) { this.nodes = nodes; }});
const target = makeTarget(), back = {};
await show(target, back, issuer, program);
assert.equal(target.nodes[0],back);
assert.equal(target.nodes[2].href,"?e=" + issuer);
assert.match(target.nodes[3].text,/Excluded from collections/);
const items=target.nodes.at(-1).children;
assert.deepEqual(items.map(x=>x.children[0].href),["?f=first","?f=second"]);
assert.match(items[1].children[0].text,/2017-18 · 0/);
assert.equal(model.figures.length,0);
assert.equal(model.fees.length,0);
assert.equal(model.entities.length,0);
for (const change of ["view","entity","fee","unmounted","edition","active"]) {
  const stale = makeTarget();
  let send;
  ctx.readCollectionScope=()=>new Promise(resolve=>{send=resolve;});
  const task=show(stale,back,issuer,program);
  if(change==="unmounted") stale.isConnected=false;
  else if(change==="edition") ctx.model=other;
  else if(change==="active") ctx.currentFee=()=>({});
  else ctx.state[change]="changed";
  send(all([first]));
  await task;
  assert.equal(stale.nodes,undefined,change);
  Object.assign(ctx,{model,state:{view:"fees",entity:issuer,fee:program},currentFee:()=>null});
}
const failed=makeTarget();
ctx.readCollectionScope=async()=>{throw new Error("unavailable");};
await show(failed,back,issuer,program);
assert.match(failed.nodes[1],/could not be loaded/);
assert.equal(failed.nodes.at(-1),back);
console.log("Historical program display, issuer and source matching, rejected rows and stale navigation passed.");
