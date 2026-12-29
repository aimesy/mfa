import assert from "node:assert/strict";
import { EXAMPLES, parseExamples } from "../lib/schedule-examples.js";
import { describe, priceProject, projectBenchmarks, sortProjects, countyAllowed,
  eligibleSubtotal, projectIssuer } from "../lib/project-analysis.js";
import { geography } from "../lib/project-places.js";
import { multiple, toUnit, usd } from "../lib/project-graphic.js";
import { PROJECT_PARTS, projectColumns, parseProjectBound } from "../lib/project-table.js";

const [house, town] = EXAMPLES;
const agency = "Sample City", today = "2026-12-23";
const line = (rowId, cents) => ({rowId, cents, how:"One home"});
const rate = (id, price, category) => ({
  agency, entity_type:"city", county:"Test", fee_program:category+" facilities", purpose_category:category,
  fee_category:category, schedule_row_id:id, review_status:"verified", rate_status:"adopted",
  basis:"per_dwelling_unit", rate:String(price), physical_pdf_page:"2", source_id:"printed",
  source_sha256:"a".repeat(64), effective_date:"2026-07-01", date_as_printed:"July 1, 2026"
});
const rates = new Map([["a",rate("a",100,"park")],["b",rate("b",200.01,"park")],
  ["c",rate("c",40,"water")],["d",rate("d",30,"water")]]);
const sample = {
  totalCount:1, total:140, basis:"range", complete:true, scenario:"New construction", notIncluded:[],
  lines:[{rowId:"a",program:"park facilities",amount:100,how:"One home"},
    {rowId:"c",program:"water facilities",amount:40,how:"One home"}],
  cases:[{label:"East",lines:[line("a",10000),line("c",4000)]},
    {label:"West",lines:[line("b",20001),line("d",3000)]}]
};
const price=(change={}, selected, list=rates) => priceProject(agency,house,{...sample,...change},list,{selected,today});
const row=price();
assert.deepEqual([row.low,row.high,row.anchor,row.count,row.complete,row.freshness],[14000,23001,18500.5,2,true,"current"]);
assert.equal(toUnit(row.anchor,row,"sqft"),18500.5/2000);
assert.equal(usd(row.anchor),"$185.01");
const parks = price({},new Set(["a","b"]));
assert.deepEqual([parks.low,parks.high,parks.anchor,parks.complete,parks.reduced],[10000,20001,15000.5,false,true]);
assert.equal(price({},new Set(["a"])),null);
assert.equal(price({},new Set(["a","d"])),null);
assert.equal(price({},new Set(["a","c","b"])),null);
assert.equal(price({totalCount:2}),null);
assert.equal(price({total:140.001}),null);
assert.equal(price({total:null}),null);
assert.equal(price({basis:"base"}),null);
assert.equal(price({cases:[sample.cases[0],sample.cases[0]]}),null);
assert.equal(price({cases:[...sample.cases].reverse()}),null);
// Even a reconciled total must not turn a simple printed rate into an
// arbitrary computed charge. Label-sensitive checks preserve complex fees.
const directRows = new Map(rates);
directRows.set("a",{...rates.get("a"),rate:"0.00125",basis:"per_square_foot"});
const direct = {totalCount:1,total:2.5,basis:"scenario",complete:true,
  scenario:"Fixed home area",notIncluded:[],
  lines:[{rowId:"a",program:"park facilities",amount:2.5,how:"rate x unit sq ft"}]};
assert.equal(priceProject(agency,house,direct,directRows,{today}).anchor,250);
assert.equal(priceProject(agency,house,{...direct,total:2.51,
  lines:[{...direct.lines[0],amount:2.51}]},directRows,{today}),null);
const centsRounding = new Map(rates);
centsRounding.set("a",{...rates.get("a"),rate:"0.0025",basis:"per_other_unit"});
const perThousand = {...direct,total:0.01,lines:[{...direct.lines[0],amount:0.01,how:"rate x unit sq ft / 1,000"}]};
assert.equal(priceProject(agency,house,perThousand,centsRounding,{today}).anchor,1);
const single = {...direct,total:100,lines:[{...direct.lines[0],amount:100,how:"rate per dwelling unit"}]};
assert.equal(priceProject(agency,house,single,rates,{today}).anchor,10000);
const wrongUnit = new Map(rates);
wrongUnit.set("a",{...rates.get("a"),basis:"per_square_foot"});
assert.equal(priceProject(agency,house,single,wrongUnit,{today}),null);
assert.equal(priceProject(agency,house,{...single,total:111,lines:[{...single.lines[0],amount:111}]},rates,{today}),null);
for (const [field,value] of Object.entries({
  agency:"Sample utility district", county:"Other", entity_type:"county", physical_pdf_page:0, rate_status:"proposed",
  review_status:"unchecked", rate:"", source_sha256:"e", source_id:"", basis:"acres_per_dwelling_unit",
  effective_date:"2027-07-01", fee_program:"Different fee", applicability_conditions:"District program • Other"
})) {
  const list = new Map(rates);
  list.set("b",{...rates.get("b"),[field]:value});
  assert.equal(price({},undefined,list),null,field);
}
// The only release-window hold: exact unreviewed Hesperia FY25–26 SFD
// source group cannot enter generic townhome comparison; detached remains.
const hesperiaIds=[1,6,11,16,21,26,31].map(n=>"hesperia-c440b65f-p18-s"+String(n).padStart(3,"0"));
const hesperiaRates=new Map(hesperiaIds.map(id=>[id,{...rate(id,1,"park"),agency:"City of Hesperia",
  source_id:"hesperia-c440b65fb3c4",source_sha256:"c440b65fb3c4f992db80637ee958dbc433b5ce788ac12288ee137e8013957133",physical_pdf_page:"18"}]));
const h={totalCount:1,total:7,basis:"scenario",complete:false,lines:hesperiaIds.map(id=>({rowId:id,program:"park facilities",amount:1,how:"One home"}))};
assert.equal(priceProject("City of Hesperia",town,h,hesperiaRates,{today}),null);
assert.equal(priceProject("City of Hesperia",town,h,hesperiaRates,{today,selected:new Set([hesperiaIds[0]])}),null);
assert.ok(priceProject("City of Hesperia",house,h,hesperiaRates,{today}));
assert.ok(priceProject("City of Hesperia",town,{...h,cases:[{label:"Reviewed classification case",lines:hesperiaIds.map(id=>line(id,100))}]},hesperiaRates,{today}));
// A geographic comparison cannot replace a fee with the same label from
// another publication or effective vintage, even if a rate is plausible.
for (const [field, value] of Object.entries({
  source_id:"other publication", source_sha256:"b".repeat(64),
  effective_date:"2025-07-01", end_date:"2026-11-30", rate_status:"reported"
})) {
  const drift = new Map(rates);
  drift.set("b",{...rates.get("b"),[field]:value});
  assert.equal(price({},undefined,drift),null,field);
  // The drift is structural, not repaired by hiding the affected program.
  assert.equal(price({},new Set(["c","d"]),drift),null,field);
}
// A multi-edition report can omit precise operative dates in both rows.
// Keep their explicit printed vintages distinct, even under charge filters.
const printedOnly = new Map([...rates].map(([id,r])=>[id,{...r,
  effective_date:"",end_date:"",date_as_printed:"FY 2026–27"}]));
assert.ok(price({},undefined,printedOnly));
printedOnly.set("b",{...printedOnly.get("b"),date_as_printed:"FY 2025–26"});
assert.equal(price({},undefined,printedOnly),null);
assert.equal(price({},new Set(["c","d"]),printedOnly),null);
const named = {...sample,cases:[sample.cases[0],
  {label:"West",lines:[{...line("b",20001),insteadOf:"a"},line("d",3000)]}]};
const namedRates = new Map(rates);
namedRates.set("b",{...rates.get("b"),fee_program:"alternate park fee"});
assert.ok(priceProject(agency,house,named,namedRates,{today}));
const namedPrint = new Map([...namedRates].map(([id,r])=>[id,{...r,
  effective_date:"",end_date:"",date_as_printed:"FY 2026–27"}]));
assert.ok(priceProject(agency,house,named,namedPrint,{today}));
namedPrint.set("b",{...namedPrint.get("b"),date_as_printed:"FY 2025–26"});
assert.equal(priceProject(agency,house,named,namedPrint,{today}),null);
namedRates.set("b",{...namedRates.get("b"),effective_date:"2025-07-01"});
assert.equal(priceProject(agency,house,named,namedRates,{today}),null);
const expired = new Map(rates);
for (const id of ["a","b"]) expired.set(id,{...rates.get(id), end_date:"2026-11-30"});
assert.equal(price({},undefined,expired).freshness,"ended");
assert.equal(price({},new Set(["c","d"]),expired).freshness,"current");
assert.equal(priceProject(agency,house,sample,rates,{today,current:new Set(),currentEvidenceUnavailable:true}).freshness,"unknown");
assert.equal(priceProject(agency,house,sample,rates,{today,current:new Set(rates.keys()),currentEvidenceUnavailable:true}).freshness,"current");
assert.equal(priceProject(agency,house,sample,expired,{today,current:new Set(),currentEvidenceUnavailable:true}).freshness,"ended");
assert.equal(eligibleSubtotal({...parks,high:0},false),false);
assert.equal(eligibleSubtotal({...parks,high:0},true),true);
assert.equal(eligibleSubtotal({...row,high:0,complete:false},true),false);
const csv="agency,example,row_type,amount,total,complete,comparison_basis,comparison_scenarios\n"+
  "A,detached_house,line,1e2,,,,\nA,detached_house,total,,100,no,range,{bad}\n";
const parsed=parseExamples(csv).get("A").get(house.id);
assert.equal(parsed.cases,null);
assert.ok(Number.isNaN(parsed.lines[0].amount));

assert.deepEqual(describe([null,0,100,100.5,400,NaN]),{n:4,min:0,max:400,mean:150.125,median:100.25});
assert.deepEqual(describe([]),{n:0,min:null,max:null,mean:null,median:null});
const peer=(name,anchor,other={})=>({...row,name,anchor,low:anchor,high:anchor,services:[],ad:[],sd:[],...other});
const a=peer("A",120), b=peer("B",100), c=peer("C",20,{county:"West",complete:false,categories:["water"]});
const x=peer("D",300,{issuer:"county"}), y=peer("E",800,{issuer:"combined"});
const z=peer("F",700,{issuer:"special"}), g=peer("G",60,{model:town});
const group=[a,b,c,x,y,z,g];
const compare=(opts,shown=[a],pool=group)=>projectBenchmarks(shown,pool,opts)[0];
assert.equal(multiple(compare().ratio),"1.2×");
assert.equal(compare().peer.partial,1);
assert.equal(compare({statistic:"mean"}).benchmark,80);
assert.equal(compare({area:"county"}).benchmark,110);
assert.deepEqual(compare({area:"county"}).peer.members,[a,b]);
assert.equal(compare({area:"visible"},[a,c],group).benchmark,70);
assert.equal(compare({area:"custom",selected:v=>[b,c].includes(v)}).benchmark,60);
assert.equal(compare({area:"custom",selected:v=>v===b}).ratio,1.2);
assert.equal(compare({match:"categories"}).benchmark,110);
for (const p of [x,y,peer("H",90,{county:"One, Two"}),peer("I",90,{county:""})]) {
  assert.equal(countyAllowed(p),false);
  assert.equal(compare({area:"county"},[p]).reason,"No county comparison");
}
for (const p of [x,y,z,g]) assert.equal(compare({},[p]).benchmark,null);
assert.equal(compare({area:"custom"}).reason,"No matching peers");
assert.equal(compare({area:"visible"}).reason,"Only this agency");
const zero=compare({},[a],[peer("J",0)]);
assert.deepEqual([zero.benchmark,zero.difference,zero.ratio,zero.reason],[0,120,null,"Zero benchmark"]);
assert.equal(compare({},[peer("K",0)],[a,b]).ratio,0);
assert.throws(()=>compare({},[a],[a,a]));
assert.deepEqual(sortProjects([a,{...b,anchor:null},c],p=>p.anchor,"desc").map(p=>p.name),["A","C","B"]);
assert.equal(projectIssuer("joint_powers_authority"),"joint");

const area=geography(row,{districtsFor:()=>({ad:[{n:22}],sd:[10]})});
assert.deepEqual(area.areas,["county/Test","ad/22","sd/10"]);
assert.ok(area.areas.every(PROJECT_PARTS.ppeer));
assert.ok(["sd/41","ad/81","ad/00","district/","district/water-1","https://example.org"].every(x=>!PROJECT_PARTS.ppeer(x)));
for (const [raw,value] of [["0",0],["1234.5",1234.5],["-.25",-.25],["999999999999.123456",999999999999.123456]]) {
  assert.equal(parseProjectBound(raw),value,raw);
}
for (const raw of ["", "1e3", "1,000", "1000000000000", "0.0000001", "Infinity", "NaN", " 1 "])
  assert.equal(parseProjectBound(raw),null,raw);
const cols=projectColumns({area:"state",areaLabel:"Statewide",statistic:"median",measure:"multiple",unit:"home"});
assert.equal(new Set(cols.map(v=>v.key)).size,cols.length);
assert.equal(cols.find(v=>v.key==="comparison").read(compare()),"1.2× statewide median");
assert.equal(cols.find(v=>v.key==="benchmark").read(compare()),1);
assert.ok(!cols.some(v=>v.key==="services"));
console.log("Project source, range, filter, precision, geographic scope and benchmark tests passed.");
