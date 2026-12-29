import assert from "node:assert/strict";
import { applyReviewed, mergeSchoolDuplicates, reconcilePublishedCounties, excludeMisfiledHoldings } from "../scripts/reviewed.mjs";
const data = () => ({years:["2023-24","2024-25"], classes:[{key:"municipal"}], agencies:[["Example city",0,0,0,0,0,0]]});
const reports = [{agency:"Example city",group:"municipal",held:["2023-24"]}];
const evidence = {agency:"Example city",checked:"2026-12-11",online:false,custodianConfirmation:"letter",archiveReview:"minutes",websiteReview:"finance"};
const red = {...evidence,year:"2024-25"};
const yellow = {...evidence,year:"2023-24",praReport:"annual report"};
assert.deepEqual(applyReviewed(data(), {reports,nonposting:[]}).nonposting, []);
for (const bad of [{...red,online:true},{...red,archiveReview:""},{...red,custodianConfirmation:""},{...red,praReport:"report"},{...yellow,praReport:""}]) {
  assert.throws(() => applyReviewed(data(),{reports,nonposting:[bad]}));
}
const d = applyReviewed(data(),{reports,nonposting:[red,yellow]});
assert.deepEqual(d.nonposting.map(r=>r.pra),[false,true]);
assert.deepEqual(d.agencies[0].slice(4),[1,0,0]);
const ledgerYears = { "Example city": ["2023-24", "2024-25"] };
const paid = applyReviewed(data(), { reports, ledgerYears, nonposting: [] });
assert.deepEqual(paid.agencies[0].slice(4), [3,3,0]);
assert.deepEqual(paid.ledgerYears, ledgerYears);
for (const years of [["2010-11"], ["2023-24","2023-24"], []]) {
  assert.throws(() => applyReviewed(data(), {reports,ledgerYears:{"Example city":years},nonposting:[]}));
}
const controllerYears = {"Example city":{"2023-24":"impact","2024-25":"utility"}};
const state = applyReviewed(data(),{reports,controllerYears,nonposting:[red,yellow]});
assert.deepEqual(state.agencies[0].slice(4),[3,3,0]);
assert.deepEqual(state.nonposting,d.nonposting);
assert.deepEqual(state.controllerOnly,controllerYears);
assert.deepEqual(applyReviewed(data(),{reports,ledgerYears,controllerYears,nonposting:[]}).controllerOnly,{});
assert.throws(()=>applyReviewed(data(),{reports,controllerYears:{"Example city":{"2023-24":"service"}},nonposting:[]}));
const exempt = data();
exempt.agencies[0][6] = 1;
assert.deepEqual(applyReviewed(exempt,{reports:[],controllerSupplement:ledgerYears,nonposting:[]}).agencies[0].slice(4),[0,0,1]);

const schools = () => ({
  years: ["2023-24"], classes: [{key:"school"}], counties: ["Kern", "Marin"],
  agencies: [["Fairfax Elementary",0,0,0,0,0,0],["Fairfax Elementary",0,0,1,0,0,0]]
});
const fairfax = {agency:"Fairfax Elementary", group:"school", processed:["2023-24"]};
const schoolReview = r => applyReviewed(schools(), {reports:[r], nonposting:[]});
assert.throws(() => schoolReview(fairfax), /Ambiguous/);
assert.throws(() => schoolReview({...fairfax, county:"Los Angeles"}), /unknown/);
assert.deepEqual(schoolReview({...fairfax, county:"Kern"}).agencies.map(a=>a.slice(4,6)), [[1,1],[0,0]]);

const schoolRoster = () => ({
  years: ["2022-23","2023-24"], classes: [{key:"school"}], counties: ["Kern"],
  types: ["unified_school_district","elementary_school_district"],
  agencies: [["Example",0,0,0,1,1,0],["Example",0,1,0,0,0,0]]
});
const filer = {agency:"Example", county:"Kern", type:"unified_school_district", years:["2022-23","2023-24"]};
const applySchool = (entry) => applyReviewed(schoolRoster(), {reports:[], nonposting:[], schoolFilings:entry});
const applied = applySchool({"1512345":filer});
assert.deepEqual(applied.agencies.map(a=>a.slice(4,6)),[[3,3],[0,0]]);
assert.deepEqual(applied.schoolFilings[0],{code:"1512345",mask:3,only:2});
assert.throws(()=>applySchool({"1512345":filer,"1512346":filer}));
for(const invalid of [{type:"unknown"},{county:"Orange"},{years:["2024-25"]},{years:[]},{years:["2023-24","2023-24"]}]) {
  assert.throws(()=>applySchool({"1512345":{...filer,...invalid}}));
}
const specialRoster = () => ({...schoolRoster(), classes:[{key:"special"}], types:["special_district","authority"]});
const specialFiler = {...filer, type:"special_district"};
{
  const record = {agency:"Example", group:"special", county:"Kern", ledgerYears:["2023-24"]};
  const run = (agencies, r) => applyReviewed({...specialRoster(), agencies}, {reports:[r], nonposting:[]});
  const [row] = specialRoster().agencies;
  const d = run([row], record);
  assert.deepEqual(d.agencies[0].slice(4,6), [3,3]);
  assert.deepEqual(d.ledgerYears, {});
  assert.deepEqual(d.districtLedgerYears, {Example:["2023-24"]});
  assert.throws(() => run(specialRoster().agencies, record));
  for (const ledgerYears of [[], ["1900-01"], ["2023-24","2023-24"]]) {
    assert.throws(() => run([row], {...record, ledgerYears}));
  }
  assert.throws(() => run([row], {...record, county:undefined}));
}
const applySpecial = entry => applyReviewed(specialRoster(), {reports:[], nonposting:[], districtFilings:entry});
const district = applySpecial({"2132-2023":specialFiler});
assert.deepEqual(district.districtFilings[0],{code:"2132-2023",mask:3,only:2});
assert.deepEqual(district.schoolFilings,{});
assert.throws(()=>applySpecial({"2132-2023":{...specialFiler,county:"Orange"}}));
const operating = applySpecial({"2132-2023":{...specialFiler,utility:["2023-24"]}});
assert.equal(operating.districtFilings[0].utility,2);
assert.throws(()=>applySpecial({"2132-2023":{...specialFiler,utility:["2024-25"]}}));
const missingCounty = {...specialRoster(),counties:["","Kern"],agencies:[["Example",0,0,0,0,0,0]]};
applyReviewed(missingCounty,{reports:[],nonposting:[],districtCounties:{Example:"Kern"},districtFilings:{"2132-2023":specialFiler}});
assert.equal(missingCounty.agencies[0][3],1);
assert.throws(()=>applyReviewed({...missingCounty,counties:["","Kern","Orange"]},{reports:[],nonposting:[],districtCounties:{Example:"Orange"}}));

const balances = applySchool({"1512345": {...filer, balance:["2023-24"], opening:["2022-23"]}});
assert.equal(balances.schoolFilings[0].balance, 2);
assert.equal(balances.schoolFilings[0].opening, 1);
assert.throws(() => applySchool({"1512345": {...filer, balance:["2022-23"], opening:["2022-23"]}}), /Invalid school balance/);
assert.throws(() => applySchool({"1512345": {...filer, opening:["2021-22"]}}), /Invalid school balance/);

const roster = () => ({
  years: ["2023-24","2024-25"], counties: ["Marin"], types: ["special_district"],
  classes: [{key:"special", left_out:[]}],
  agencies: [["Former",0,0,0,1,1,0],["Current",0,0,0,2,0,0]]
});
const alias = {alias:"Former",agency:"Current",county:"Marin",aliasCounty:"Marin",controllerID:"1234"};
const reviewAliases = {reports:[],nonposting:[],districtAliases:[alias],
  districtFilings:{"1234-2025":{agency:"Current",county:"Marin",type:"special_district",years:["2024-25"]}}};
const consolidated = applyReviewed(roster(),reviewAliases);
assert.deepEqual(consolidated.agencies,[["Current",0,0,0,3,3,0]]);
assert.deepEqual(consolidated.districtAliases,{0:["Former"]});
assert.equal(consolidated.districtFilings[0].mask,2);
assert.deepEqual(consolidated.classes[0].left_out,[{label:"Merged duplicates",count:1}]);
for (const bad of [{controllerID:""},{agency:"Former"},{aliasCounty:"Elsewhere"}]) {
  assert.throws(()=>applyReviewed(roster(),{...reviewAliases,districtAliases:[{...alias,...bad}]}));
}

const formerSchool = () => ({years:["2014-15"], counties:["Marin"], types:["elementary_school_district"],
  classes:[{key:"school",left_out:[]}], agencies:[["Former School",0,0,0,0,0,0],["Active School",0,0,0,0,0,0]]});
const former = {agency:"Former School",county:"Marin",type:"elementary_school_district",code:"2100001",
  status:"Merged",updated:"2006-01-01",campuses:1,lastCampus:"2005-06-30"};
const archiveReview = (change={}) => ({reports:[],nonposting:[],historicalSchools:{years:["2014-15"],
  source:"https://www.cde.ca.gov/",sha256:"a".repeat(64),districts:[{...former,...change}]},
  schoolFilings:{"2100002":{agency:"Active School",county:"Marin",type:former.type,years:["2014-15"]}}});
const archiveResult=applyReviewed(formerSchool(),archiveReview());
assert.equal(archiveResult.agencies.length,1);
assert.equal(archiveResult.agencies[0][0],"Active School");
assert.equal(archiveResult.schoolFilings[0].code,"2100002");
assert.equal(archiveResult.classes[0].left_out[0].count,1);
for(const change of [{updated:"2014-07-01"},{lastCampus:"2014-07-01"},{status:"Active"},{campuses:0},{code:"2100002"}])
  assert.throws(()=>applyReviewed(formerSchool(),archiveReview(change)));
const withHeldReport=formerSchool();
withHeldReport.agencies[0][4]=1;
assert.throws(()=>applyReviewed(withHeldReport,archiveReview()));

const pairedSchools = () => ({years:["2020-21"], counties:["Sonoma"], types:["elementary","high"],
  classes:[{key:"school"}],agencies:[["Elementary",0,0,0,0,0,0],["High",0,1,0,1,0,0]]});
const pair = [{agency:"Elementary",type:"elementary",county:"Sonoma",directoryCode:"4910001"},
  {agency:"High",type:"high",county:"Sonoma",directoryCode:"4910002"}];
const pairReview = (members=pair) => ({reports:[],nonposting:[],sharedSchoolFilings:{"4940000":{members,years:["2020-21"]}}});
const paired = applyReviewed(pairedSchools(),pairReview());
assert.deepEqual(paired.agencies.map(a=>a.slice(4,6)),[[1,1],[1,1]]);
assert.equal(paired.schoolFilings[0].code,paired.schoolFilings[1].code);
assert.equal(paired.schoolFilings[1].shared,"4910002");
for (const members of [[pair[0]], [pair[0],pair[0]], [pair[0],{...pair[1],directoryCode:"5010002"}]])
  assert.throws(()=>applyReviewed(pairedSchools(),pairReview(members)));
assert.throws(()=>applyReviewed(pairedSchools(),{...pairReview(),schoolFilings:{"4910001":{...pair[0],years:["2020-21"]}}}));

{
  const both = () => ({
    years:["2024-25"], counties:["Example"], types:["education","authority"],
    classes:[{key:"school",left_out:[]},{key:"special",left_out:[]}],
    agencies:[["Joint authority",0,0,0,1,0,0],["Joint authority",1,1,0,0,0,0]]
  });
  const src = "aaaa-1234";
  const match = {agency:"Joint authority", county:"Example", schoolType:"education", specialType:"authority",
    keep:"school", controllerID:"345", source:src, row:3};
  const rules = m => ({reports:[], nonposting:[], sharedRoster:{matches:[m],
    sources:{[src]:{sheet:"ENTITIES",sha256:"b".repeat(64),url:"https://bythenumbers.sco.ca.gov/d/"+src}}}});
  const out = applyReviewed(both(),rules(match));
  assert.deepEqual(out.agencies,[both().agencies[0]]);
  assert.equal(out.classes[1].left_out[0].count,1);
  for (const bad of [{county:""}, {row:1}, {controllerID:""}, {specialType:"other"}, {keep:"special"}])
    assert.throws(()=>applyReviewed(both(),rules({...match,...bad})));
  const screened = both();
  screened.agencies[1][6]=1;
  assert.throws(()=>applyReviewed(screened,rules(match)));
}

{
  const twoSchools = () => ({inventory_utc:"snapshot",years:["2022-23","2023-24"],
    classes:[{key:"school"}], counties:["Example"], agencies:[
      ["Authority",0,0,0,3,2,0],["District",0,0,0,0,0,0]
    ]});
  const fix = {agency:"Authority",recipient:"District",county:"Example",inventory:"snapshot",years:["2022-23","2023-24"]};
  const correct = r => applyReviewed(twoSchools(), {reports:[],nonposting:[],misfiledSchoolReports:[r]});
  assert.deepEqual(correct(fix).agencies[0].slice(4),[2,2,0]);
  assert.deepEqual(correct({...fix,inventory:"prior"}).agencies,twoSchools().agencies);
  assert.throws(()=>correct({...fix,recipient:"Authority"}));
}
{
  const roster = () => ({inventory_utc:"v1",years:["2023-24"],classes:[{key:"special"}],
    counties:["","Monterey"],agencies:[["Host",0,0,0,1,0,0],["JPA",0,0,1,0,0,0]]});
  const fix = {group:"special",agency:"Host",county:"",recipient:"JPA",recipientCounty:"Monterey",inventory:"v1",years:["2023-24"]};
  const apply = correction => applyReviewed(roster(),{reports:[{agency:"JPA",county:"Monterey",group:"special",processed:fix.years}],
    nonposting:[],misfiledReports:[correction]}).agencies.map(a=>a.slice(4,6));
  assert.deepEqual(apply(fix),[[0,0],[1,1]]);
  assert.deepEqual(apply({...fix,inventory:"old"}),[[1,0],[1,1]]);
  assert.throws(()=>apply({...fix,recipientCounty:""}));
}

{
  const report = {agency:"Example city", group:"municipal", county:"Lake", processed:["2023-24"]};
  const apply = (year, id, page) => applyReviewed({...data(), counties:["Lake"]}, {
    reports:[{...report, accountReports:{label:"Sewer fees", pages:{[year]:[id, page]}}}], nonposting:[]
  });
  const result = apply("2023-24", "source-1", 2);
  assert.deepEqual(result.agencies[0].slice(4), [1, 1, 0]);
  assert.deepEqual(result.accountReports[0].pages["2023-24"], ["source-1", 2]);
  assert.throws(() => apply("2024-25", "source-1", 2));
  assert.throws(() => apply("2023-24", "source-1", 0));
  assert.throws(() => apply("2023-24", "x&pg=5", 2));
}

{
  const agency = "Example elementary", county = "Example";
  const rule = {agency, county, code:"0961978", aliasID:"cde-cd-0961978", rosterID:"09619780000000", aliasType:"unified_school_district"};
  const review = {schoolDuplicates:[rule], schoolFilings:{"0961978":{agency,county,type:"elementary_school_district"}}};
  const snapshot = {classes:[{key:"school",left_out:[]}], counties:[county,"Other"],
    types:[rule.aliasType,"elementary_school_district"], agencies:[
      [agency,0,0,0,2,2,0,["alias"]], [agency,0,1,0,1,1,0], [agency,0,0,1,0,0,0]]};
  assert.throws(() => mergeSchoolDuplicates(snapshot, {...review,schoolDuplicates:[{...rule,code:"0961979"}]}));
  mergeSchoolDuplicates(snapshot, review);
  mergeSchoolDuplicates(snapshot, review);
  assert.deepEqual(snapshot.agencies, [[agency,0,1,0,3,3,0,["alias"]],[agency,0,0,1,0,0,0]]);
  assert.equal(snapshot.classes[0].left_out[0].count,1);
}

{
  const {readFileSync} = await import("node:fs");
  const v = JSON.parse(readFileSync(new URL("../scripts/reviewed-reports.json", import.meta.url)));
  const {sewer2810, sewerSources} = v;
  const districtFilings = Object.fromEntries(["2810-2015","5850-2015"].map(k => [k,v.districtFilings[k]]));
  const inputs = {reports:[],nonposting:[],sewer2810,sewerSources,districtFilings};
  const roster = () => ({
    years:v.historicalSchools.years, classes:[{key:"special"}], counties:["Sacramento"], types:["special_district"],
    agencies:[["Sacramento Area Sewer District (SacSewer)",0,0,0,0,0,0],["Sacramento Regional County Sanitary (Sacramento)",0,0,0,0,0,0]]
  });
  const result = applyReviewed(roster(), inputs);
  assert.deepEqual(result.agencies.map(a => a.slice(4,6)), [[511,511],[1919,1919]]);
  assert.deepEqual(Object.values(result.districtFilings).map(x => x.code), ["2810-2015","5850-2015"]);
  assert.throws(() => applyReviewed(roster(), {...inputs, sewer2810:sewer2810.slice(1)}));
  assert.throws(() => applyReviewed(roster(), {...inputs, districtFilings:{...districtFilings,"5850-2023":{}}}));
}

{
  const fy = "2024-25", id = "annual-0a91f156be57332d85-c8e1f51ef9935c";
  const row = {record_id:id,receiving_entity:"Fairfax Elementary",county:"Kern",fiscal_year:fy};
  const filing = {file:"reported-fee-collections.csv",record_id:id,row};
  const marin = {county:"Marin", agency_name:row.receiving_entity, published_records:{[fy]:[filing]}, published_years:[fy],
    held_annual:{}, annual_candidates:[], annual_years_held_provisional:[fy]};
  const kern = {county:"Kern", agency_name:row.receiving_entity, published_records:{}, published_years:[]};
  const inventory = {"21653260000000":marin,"15634610000000":kern};
  row.county = "Marin";
  assert.throws(() => reconcilePublishedCounties(inventory));
  row.county = "Kern";
  reconcilePublishedCounties(inventory);
  reconcilePublishedCounties(inventory);
  assert.deepEqual(kern.published_records[fy],[filing]);
  assert.deepEqual(marin.published_years,[]);
  assert.deepEqual(marin.annual_years_held_provisional,[]);
  const rule = {agencyID:"21653260000000",agency:marin.agency_name,county:marin.county,years:[fy],excludedHashes:["bad"]};
  const review = {misfiledSchoolReports:[rule],misfiledReports:[]};
  marin.annual_years_held_provisional = [fy];
  marin.held_annual[fy] = [{sha256:"bad"},{sha256:"new"}];
  excludeMisfiledHoldings(inventory,review);
  assert.deepEqual(marin.annual_years_held_provisional,[fy]);
  marin.held_annual[fy].pop();
  excludeMisfiledHoldings(inventory,review);
  assert.deepEqual(marin.annual_years_held_provisional,[]);
}

{
  const program = "North County Regional Occupational Center/Program (ROC/P)";
  const first = "2023-24", second = "2024-25";
  const school = {agencyID:"43766200000000", agency:program, county:"Santa Clara"};
  const review = {misfiledReports:[], misfiledSchoolReports:[
    {...school, recipient:"Palo Alto Unified", years:[first, second], excludedHashes:["pa23","pa24"]},
    {...school, recipient:"Fremont Union High", years:[second], excludedHashes:["fu24","five-year"]}
  ]};
  const inventory = {[school.agencyID]:{
    agency_name:program, county:school.county, annual_candidates:[], published_years:[],
    annual_years_held_provisional:[first, second],
    held_annual:{[first]:[{sha256:"pa23"},{sha256:"fu24"}],
      [second]:[{sha256:"pa24"},{sha256:"fu24"},{sha256:"five-year"}]}
  }};
  const entry = inventory[school.agencyID];
  excludeMisfiledHoldings(inventory, review);
  // The Fremont review applies only to the second year.
  assert.deepEqual(entry.annual_years_held_provisional,[first]);
  entry.held_annual[first].pop();
  excludeMisfiledHoldings(inventory, review);
  assert.deepEqual(entry.annual_years_held_provisional,[]);
}

{
  const fy = "2022-23", id = "s5r157-b851259b6951669c-2022-23-fees";
  const row = {record_id:id, receiving_entity:"McFarland Unified School District", county:"Kern", fiscal_year:fy};
  const report = {file:"reported-fee-collections.csv", record_id:id, row};
  const district = {agency_name:"McFarland Unified", county:"Kern"};
  const former = {...district, agency_type:"elementary_school_district", status:"Merged",
    held_annual:{}, annual_candidates:[], annual_years_held_provisional:[],
    published_records:{[fy]:[report]}, published_years:[fy]};
  const active = {...district, agency_type:"unified_school_district", published_records:{}, published_years:[]};
  const inventory = {"15636360000000":former, "15739080000000":active};
  assert.throws(() => reconcilePublishedCounties({...inventory, "15739080000000":former}), /Conflicting/);
  const extra = structuredClone(inventory);
  extra["15636360000000"].published_records[fy].push({record_id:"unreviewed"});
  reconcilePublishedCounties(extra);
  assert.deepEqual(extra["15636360000000"].published_years, [fy]);
  assert.deepEqual(extra["15636360000000"].published_records[fy], [{record_id:"unreviewed"}]);
  reconcilePublishedCounties(inventory);
  reconcilePublishedCounties(inventory);
  assert.deepEqual(active.published_records, {[fy]:[report]});
  assert.deepEqual(active.published_years, [fy]);
  assert.deepEqual(former.published_records, {});
  assert.deepEqual(former.published_years, []);
}

{
  const school = {
    agency:"Example", county:"Kern", type:"elementary_school_district", code:"1563347",
    rosterID:"15633470000000", lapsed:"2021-07-01", finalRegister:"2021-22",
    lastLEAName:"Example (lapsed 7/1/2021)", directoryStatus:"Closed",
    years:["2022-23","2023-24"], archiveSHA256:"a".repeat(64), databaseSHA256:"b".repeat(64),
    archiveURL:"https://www3.cde.ca.gov/fiscal-downloads/sacs_data/2021-22/sacs2122.exe"
  };
  const apply = (reviews, mask = 2, filing) => applyReviewed({
    years:["2020-21","2021-22","2022-23","2023-24"], counties:["Kern"], types:[school.type],
    classes:[{key:"school"}], agencies:[["Example",0,0,0,mask,mask,0]]
  }, {reports:[], nonposting:[], schoolLapses:reviews, schoolFilings:filing});
  const result = apply([school]);
  assert.equal(result.schoolLapses[0].after, 12);
  assert.deepEqual(result.agencies[0].slice(4), [2,2,0]);
  assert.equal(apply([{...school, lastLEAName:"Example (Lapsed 7/1/21)"}]).schoolLapses[0].after, 12);
  for (const bad of [{code:"1563348"}, {lapsed:"2021-07-02"}, {lapsed:"2021-02-30"},
    {lapsed:"2022-07-01", lastLEAName:"Example (lapsed 7/1/22)"},
    {finalRegister:"2022-23"}, {years:["2023-24"]}, {years:["2021-22",...school.years]},
    {archiveURL:"https://example.org/file.exe"}, {county:"Other"}, {directoryStatus:"Active"},
    {type:"unified_school_district"}, {rosterID:school.code}, {lastLEAName:"Example"}])
    assert.throws(() => apply([{...school,...bad}]), /school lapse/);
  assert.throws(() => apply([school,school]), /school lapse/);
  assert.throws(() => apply([school], 4), /Conflicting school lapse/);
  const filing = {agency:school.agency, county:school.county, type:school.type, years:["2021-22"]};
  assert.throws(() => apply([school], 0, {"1563348":filing}), /school lapse/);
  assert.throws(() => apply([school], 0, {[school.code]:{...filing, years:["2022-23"]}}), /Conflicting school lapse/);
  assert.equal(apply([school], 0, {[school.code]:filing}).schoolFilings[0].mask, 2);
}

const newlyIncorporated = () => ({...data(), types:["city"], counties:["Example"]});
const incorporation = {agency:"Example city", county:"Example", date:"2024-07-01", source:"City clerk"};
const incorporated = (r, other = {}) => applyReviewed(newlyIncorporated(), {
  reports:[], nonposting:[], incorporations:[r], ...other,
});
assert.equal(incorporated(incorporation).incorporations[0].before, 1);
assert.equal(incorporated({...incorporation,date:"2024-06-30"}).incorporations[0].before, 0);
for (const invalid of [{date:"2024-02-31"},{date:"2025-07-01"},{source:" "},{county:"Unknown"}])
  assert.throws(() => incorporated({...incorporation,...invalid}));
assert.throws(() => incorporated(incorporation, {reports}));
assert.throws(() => incorporated(incorporation, {nonposting:[{...red,year:"2023-24"}]}));
assert.throws(() => incorporated(incorporation, {incorporations:[incorporation,incorporation]}));

{
  const review = {agency:"Example city", county:"Lake", years:["2024-25"], source:"Finance response"};
  const run = (noFeeYears, other = {}) => applyReviewed({...data(), counties:["Lake"]},
    {reports, nonposting:[], noFeeYears, ...other});
  const note = {agency:review.agency, county:review.county, year:"2024-25",
    source:"Partial year", label:"Budget", url:"https://example.org/b.pdf"};
  const withNotes = (openEvidence, noFee = []) => run(noFee, {openEvidence});
  const partial = withNotes([note]);
  const nextNote = {...note, year:"2025-26"};
  const extended = records => run([], {openEvidence:[nextNote], municipalExtension:{year:nextNote.year, records}});
  assert.deepEqual(extended([]).openEvidence, [nextNote]);
  assert.deepEqual(extended([]).agencies, run([]).agencies);
  assert.throws(() => extended([{agency:note.agency, county:note.county, status:"ledger", ledger:true, detail:"Payments"}]), /Resolved year/);
  assert.deepEqual(partial.openEvidence, [note]);
  assert.deepEqual(partial.agencies, run([]).agencies);
  for (const patch of [{county:"Other"}, {source:" "}, {label:""}, {year:"2023-24"},
    {url:"javascript:void(0)"}, {year:"2012-13"}])
    assert.throws(() => withNotes([{...note, ...patch}]));
  assert.throws(() => withNotes([note, note]));
  assert.throws(() => withNotes([note], [review]));
  const result = run([review]);
  assert.deepEqual(result.noFeeYears, [review]);
  const linked = {...review, links:[{label:"Audit", url:"https://example.org/audit.pdf#page=10"}]};
  assert.deepEqual(run([linked]).noFeeYears, [linked]);
  for (const links of ["bad", [null], [{label:" ", url:"https://example.org"}], [{label:"Audit", url:"javascript:void(0)"}]])
    assert.throws(() => run([{...review, links}]));
  assert.deepEqual(result.agencies[0].slice(4), [1,0,0]);
  for (const patch of [{source:" "}, {county:"Other"}, {years:[]}, {years:["2010-11"]},
      {years:["2024-25","2024-25"]}, {years:["2023-24"]}])
    assert.throws(() => run([{...review, ...patch}]));
  assert.throws(() => run([review,review]));
  assert.throws(() => run([review], {nonposting:[red]}));
  assert.throws(() => run([review], {ledgerYears}));
  assert.throws(() => run([review], {controllerYears}));
}

{
  const year = "2014-15";
  const rule = {agencyID:"rose", agency:"Rosemead city", county:"Los Angeles",
    years:[year], excludedHashes:["fee-schedule"]};
  const review = {misfiledSchoolReports:[], misfiledReports:[], nonAnnualHoldings:[rule]};
  const remaining = (hashes, published = [], candidates = []) => {
    const rose = {agency_name:rule.agency, county:rule.county,
      held_annual:{[year]:hashes.map(sha256 => ({sha256}))},
      annual_years_held_provisional:[year], published_years:published, annual_candidates:candidates};
    excludeMisfiledHoldings({rose}, review);
    return rose.annual_years_held_provisional;
  };
  assert.deepEqual(remaining(["fee-schedule"]), []);
  assert.deepEqual(remaining(["fee-schedule", "new-report"]), [year]);
  assert.deepEqual(remaining(["fee-schedule"], [year]), [year]);
  assert.deepEqual(remaining(["fee-schedule"], [], ["pending"]), [year]);
}

{
  const note = {group:"special", agency:"Example", county:"Kern", year:"2023-24",
    source:"Survey percentage", label:"Survey", url:"https://example.org/fees.csv"};
  const run = (openEvidence, districtFilings = {}, held = false) => {
    const roster = specialRoster();
    roster.agencies = roster.agencies.slice(0, 1);
    if (held) roster.agencies[0][4] |= 1 << roster.years.indexOf(note.year);
    return applyReviewed(roster, {reports:[], nonposting:[], openEvidence, districtFilings});
  };
  assert.deepEqual(run([note]).openEvidence, [note]);
  assert.deepEqual(run([note], {}, true).openEvidence, [note]);
  assert.deepEqual(run([note]).agencies, run([]).agencies);
  assert.throws(() => run([note], {"2132-2023":specialFiler}));
  assert.throws(() => run([{...note, group:"municipal"}]));
}

{
  const noCampus = {campuses:0, lastCampus:"", rosterID:"21000010000000", registersChecked:1};
  assert.equal(applyReviewed(formerSchool(), archiveReview(noCampus)).agencies.length, 1);
  for (const change of [{registersChecked:0}, {rosterID:"21000020000000"}, {lastCampus:"2016-01-01"}]) {
    assert.throws(() => applyReviewed(formerSchool(), archiveReview({...noCampus, ...change})));
  }
}

{
  const event = {agency:"Active School", county:"Marin", reportedName:"Active School",
    type:"elementary_school_district", code:"2100002", effective:"2015-07-01", status:"New",
    source:"https://www.cde.ca.gov/ds/si/ds/reorg1516.asp", years:["2014-15"]};
  const run = (r, mask = 0) => {
    const d = formerSchool();
    d.agencies[1][4] = mask;
    return applyReviewed(d, {reports:[], nonposting:[], schoolReorganizations:[r]});
  };
  assert.equal(run(event).schoolReorganizations[1].excluded, 1);
  assert.throws(() => run(event, 1));
  for (const bad of [{status:"Closed"}, {years:[]}, {effective:"2015-06-30"}, {source:""}])
    assert.throws(() => run({...event, ...bad}));

  const opening = {...event, effective:"2015-09-01",
    archiveURL:"https://web.archive.org/web/20160113101718id_/http://www.cde.ca.gov:80/ds/si/ds/reorg1516.asp"};
  const closing = {...event, status:"Closed", effective:"2016-06-06",
    source:"https://www.cde.ca.gov/ds/si/ds/reorg1617.asp", years:["2016-17","2017-18"]};
  const schoolHistory = (events, mask = 2) => {
    const d = formerSchool();
    d.years.push("2015-16","2016-17","2017-18");
    d.agencies[1][4] = mask;
    return applyReviewed(d, {reports:[], nonposting:[], schoolReorganizations:events}).schoolReorganizations;
  };
  const paired = schoolHistory([closing, opening]);
  assert.deepEqual(paired[1], {code:event.code, events:[opening,closing], before:1, after:12, excluded:13});
  assert.deepEqual(schoolHistory([opening,closing]), paired);
  // A mid-year closure leaves the partial year in scope.
  assert.equal(schoolHistory([{...closing, source:event.source, effective:"2016-04-06"}])[1].excluded, 12);
  assert.throws(() => schoolHistory([opening,closing], 8), /Conflicting school/);
  for (const bad of [
    [opening, opening], [closing, closing], [opening, {...closing, code:"2100001"}],
    [opening, {...closing, agency:"Former School"}],
    [opening, {...closing, source:event.source, effective:"2015-08-31"}],
    [{...opening, effective:"2015-09-31"}], [{...opening, effective:"2016-07-01"}],
    [{...opening, archiveURL:opening.archiveURL.replace("1516.asp","1617.asp")}],
    [{...opening, archiveURL:opening.archiveURL.replace("web.archive.org","example.org")}],
  ]) assert.throws(() => schoolHistory(bad), /Invalid school reorganization/);
}

{
  const sample = () => ({...data(), counties:["Lake"], classes:[{key:"municipal"},{key:"school"}],
    agencies:[["Example city",0,0,0,0,0,0],["Older city",0,0,0,0,0,0],["School",1,1,0,0,0,0]]});
  const record = {agency:"Example city",county:"Lake",status:"ledger",detail:"Account activity",ledger:true,names:[]};
  const run = (records, year="2025-26") => applyReviewed(sample(), {
    reports:[], nonposting:[], noApplicableFees:[{agency:"Older city",source:"Historical statement"}],
    municipalExtension:{year,records}
  });
  const d=run([record]);
  assert.deepEqual(d.years,["2023-24","2024-25","2025-26"]);
  assert.deepEqual(d.agencies.map(a=>a.slice(4,7)),[[4,4,0],[0,0,0],[0,0,0]]);
  assert.deepEqual(d.noFeeYears[0].years,["2023-24","2024-25"]);
  assert.deepEqual(d.ledgerYears["Example city"],["2025-26"]);
  assert.equal(run([{...record,status:"open"}]).agencies[0][5],0);
  const revenue = {...record,status:"other fund figures",names:["City of Example"],ledger:false};
  assert.equal(run([revenue]).agencies[0][5],4);
  assert.equal(run([revenue]).agencies[0][7],undefined);
  assert.throws(()=>run([{...revenue,names:[]}]));
  assert.throws(()=>run([record,record]));
  assert.throws(()=>run([{...record,county:"Orange"}]));
  assert.throws(()=>run([{...record,agency:"School"}]));
  assert.throws(()=>run([record],"2026-27"));
}

{
  const sample = data();
  sample.classes.push({key:"school"});
  sample.agencies[0][7] = ["City of Fullerton", "Fullerton School District"];
  sample.agencies.push(["Fullerton Elementary",1,0,0,0,0,0,["Fullerton School District"]]);
  const result = applyReviewed(sample, {reports:[], nonposting:[]});
  assert.deepEqual(result.agencies[0][7], ["City of Fullerton"]);
  assert.deepEqual(result.agencies[1][7], ["Fullerton School District"]);
}

if (process.env.MFA_DATA_ROOT) {
  const { readFileSync } = await import("node:fs");
  const index = JSON.parse(readFileSync(process.env.MFA_DATA_ROOT + "/data/municipal-years.json"));
  for (const [agency, entry] of Object.entries(index)) {
    const names = [...entry.names, ...Object.values(entry.years).flatMap(row => row.slice(0, 3).flat())];
    for (const name of names) assert.doesNotMatch(name, /\bSchool District$/i, agency);
  }
}
{
  const sample = {agency:"Example city",county:"Orange",checked:"2026-12-14",source_id:"city",url:"https://example.org/fees",
    source_sha256:"a".repeat(64),label:"No city impact fees",detail:"Service providers set their own rates."};
  const withStatement = entries => applyReviewed({...data(),counties:["Orange"]},{reports:[],nonposting:[],scheduleStatements:entries});
  const d = withStatement([sample]);
  assert.deepEqual(d.scheduleStatements,[sample]);
  const other = {...sample, source_id:"second-source", source_sha256:"d".repeat(64), url:"https://example.org/second.pdf"};
  const both = withStatement([sample, other]);
  assert.deepEqual(both.scheduleStatements, [sample, other]);
  assert.deepEqual(both.agencies[0].slice(4,7), [0,0,0]);
  assert.throws(() => withStatement([sample, {...sample, label:"Another label"}]), /Invalid fee schedule statement/);
  assert.deepEqual(d.agencies[0].slice(4,7),[0,0,0]);
  assert.deepEqual(d.nonposting,[]);
  assert.throws(() => withStatement([sample,sample]),/Invalid fee schedule statement/);
  for (const changes of [{county:"Ventura"},{url:"http://example.org"},{label:""},{source_sha256:"x"}])
    assert.throws(() => withStatement([{...sample,...changes}]),/Invalid fee schedule statement/);
}

{
  const run = (fy, names) => applyReviewed({...data(), counties:["Lake"], classes:[{key:"special"}],
    agencies:[["A",0,0,0,0,0,0],["B",0,0,0,0,0,0]]},
    {reports:[{agency:"A",county:"Lake",group:"special",processed:[fy],names}],
    nonposting:[],municipalExtension:{year:"2025-26",records:[]}});
  assert.deepEqual(run("2025-26",["A District"]).agencies.map(a=>a.slice(4,6)),[[4,4],[0,0]]);
  assert.throws(()=>run("2026-27",["A District"]),/Unknown fiscal year/);
  assert.throws(()=>run("2025-26",[]),/Unknown fiscal year/);
}

// The inventory snapshot is a dated record of harvesting and processing, not
// the current published municipal-year coverage. Compare its masks to the
// exact reviewed release (never silently to a newer release). Independently
// reconcile the currently mounted release against its own source ledger below.
if (process.env.MFA_DATA_ROOT) {
  const {readFileSync} = await import("node:fs");
  const coverage = JSON.parse(readFileSync(new URL("../coverage/coverage.json", import.meta.url)));
  const reviewed = JSON.parse(readFileSync(new URL("../scripts/reviewed-reports.json", import.meta.url)));
  const {execFileSync} = await import("node:child_process");
  const {createHash} = await import("node:crypto");
  const {parseCsvObjects} = await import("../lib/csv.js");
  const {municipalReleaseCoverage} = await import("../lib/municipal-release-coverage.js");
  const root = process.env.MFA_DATA_ROOT;
  assert.match(coverage.reviewed_release, /^[0-9a-f]{40}$/);
  // MFA_DATA_ROOT is a data checkout. A shallow checkout needs the reviewed
  // commit locally as well; never make a network fetch from a test.
  const index = JSON.parse(execFileSync("git", ["-C", root, "show",
    coverage.reviewed_release + ":data/municipal-years.json"], {maxBuffer:8*1024*1024, stdio:["ignore","pipe","inherit"]}));
  const rows = coverage.agencies.filter(row => coverage.classes[row[1]].key === "municipal");
  const byName = new Map(rows.map(row => [row[0], row]));
  const owner = new Map();
  assert.equal(byName.size, rows.length);
  assert.equal(rows.length, Object.keys(index).length);
  assert.equal(reviewed.commit, coverage.reviewed_release);
  assert.deepEqual(coverage.municipalExtension, reviewed.municipalExtension);
  const {year, records} = reviewed.municipalExtension;
  const extension = new Map(records.map(row => [row.agency, row]));
  assert.equal(extension.size, records.length);
  assert.equal(year, coverage.years.at(-1));
  for (const [agency, {names, years}] of Object.entries(index)) {
    const row = byName.get(agency);
    assert.ok(row, agency);
    assert.deepEqual(Object.keys(years), coverage.years, agency);
    for (const name of names) {
      assert.equal(owner.get(name) ?? agency, agency, name);
      owner.set(name, agency);
    }
    const payments = [];
    for (const [i, fy] of coverage.years.entries()) {
      const [annual, fund, other, category, ledger, status] = years[fy];
      const key = agency + " " + fy;
      const actual = !["open", "before", "no fees"].includes(status);
      assert.equal(Boolean(row[4] & (1 << i)), actual, key);
      assert.equal(Boolean(row[5] & (1 << i)), actual, key);
      if (ledger) payments.push(fy);
      const supplemental = Boolean(reviewed.controllerSupplement?.[agency]?.includes(fy));
      assert.equal(Boolean(coverage.controllerYears?.[agency]?.includes(fy)), Boolean(category || supplemental), key);
      const filingOnly = ["impact", "utility", "capital"].includes(status);
      assert.equal(coverage.controllerOnly?.[agency]?.[fy], filingOnly ? category : undefined, key);
      if (filingOnly) assert.equal(annual.length + fund.length + other.length + Number(ledger), 0, key);
      for (const name of annual) {
        assert.ok(names.includes(name), key + " municipality link");
        assert.ok(row[7]?.includes(name), key + " annual link");
      }
      if (fy === year) {
        const ext = extension.get(agency);
        assert.equal(ext?.status ?? "open", status, key);
        assert.equal(Boolean(ext?.ledger), ledger, key);
        if (ext) assert.equal(ext.county, coverage.counties[row[3]], key);
      }
    }
    assert.deepEqual(coverage.ledgerYears[agency] ?? [], payments, agency);
    assert.deepEqual(reviewed.ledgerYears[agency] ?? [], payments.filter(fy => fy !== year), agency);
  }
  assert.equal(owner.get("Atwater city"), "Atwater city");
  assert.equal(owner.get("City of Atwater"), "Atwater city");
  assert.deepEqual(index["Atwater city"].years["2022-23"].slice(0, 2), [["City of Atwater"], ["Atwater city"]]);

  // Current release checks: all index tuples must correspond to the
  // manifest-pinned municipal CSV, and each publication/page must exist in
  // the source registry and the correct underlying collection/fund ledger.
  const manifest = JSON.parse(readFileSync(root + "/manifest.json"));
  const files = new Map(manifest.files.map(r => [r.path, r]));
  const verified = file => {
    const bytes = readFileSync(root + "/" + file);
    const rec = files.get(file);
    assert.ok(rec, "manifest entry " + file);
    assert.equal(bytes.length, rec.bytes, file + " byte length");
    assert.equal(createHash("sha256").update(bytes).digest("hex"), rec.sha256, file + " source hash");
    return bytes.toString("utf8");
  };
  const csv = file => parseCsvObjects(verified(file)).rows;
  const current = JSON.parse(verified("data/municipal-years.json"));
  const all = rows.map(r => r[0]);
  assert.deepEqual(Object.keys(current).sort(), [...all].sort(), "current municipal roster");
  const currentRows = csv("data/municipal-years.csv");
  const sourceRows = csv("data/municipal-sources.csv");
  const key = (...values) => JSON.stringify(values);
  const currentByKey = new Map(currentRows.map(r => [key(r.agency,r.fiscal_year),r]));
  assert.equal(currentByKey.size, all.length * coverage.years.length, "one current tuple per jurisdiction-year");
  assert.equal(currentByKey.size, currentRows.length, "no duplicate municipal-year CSV rows");
  const registry = new Set(csv("sources/index.csv").map(r => key(r.source_id,r.source_sha256)));
  const ledgerKeys = new Map(["reported-fee-collections","fee-account-figures"].map(table =>
    [table,new Set(csv("data/"+table+".csv").map(r=>key(r.receiving_entity,r.fiscal_year,r.source_id,r.source_sha256,r.physical_pdf_page,r.measure)))]));
  const sourcesByKey = new Map();
  for (const r of sourceRows) {
    assert.ok(registry.has(key(r.source_id,r.pdf_sha256)), r.source_id + " registered source hash");
    const pages = r.pdf_pages.split(/[\s,]+/).filter(Boolean);
    assert.ok(pages.length && pages.every(p => /^\d+$/.test(p)), r.source_id + " physical pages");
    const ledger = ledgerKeys.get(r.table);
    assert.ok(ledger, r.table);
    for (const page of pages) assert.ok(ledger.has(key(r.release_name,r.fiscal_year,r.source_id,r.pdf_sha256,page,r.measure)),
      [r.agency,r.fiscal_year,r.source_id,page,r.measure].join(" "));
    const k = key(r.agency,r.fiscal_year,r.release_name,r.table);
    const measures = sourcesByKey.get(k) || new Set();
    measures.add(r.measure); sourcesByKey.set(k,measures);
  }
  const statusCounts = new Map();
  const currentOwner = new Map();
  for (const [name,entry] of Object.entries(current)) {
    assert.deepEqual(Object.keys(entry.years), coverage.years, name);
    for (const alias of entry.names) {
      assert.equal(currentOwner.get(alias) ?? name,name,"release alias "+alias);
      currentOwner.set(alias,name);
    }
    for (const [fy,t] of Object.entries(entry.years)) {
      const k = key(name,fy); const r = currentByKey.get(k);
      assert.ok(r,k);
      assert.equal(r.county,coverage.counties[byName.get(name)[3]],k+" county");
      for (const [i,col] of ["collection_names","fund_collection_names","other_fund_names"].entries()) {
        assert.deepEqual(t[i], r[col] ? r[col].split(" | ") : [], k+" "+col);
        for (const label of t[i]) {
          if (i<2) assert.ok(label===name || entry.names.includes(label),k+" collection alias "+label);
          // Other-fund-only records may retain a printed agency alias not
          // promoted to the collection-name directory. Source rows still
          // establish the ownership without inventing a collection link.
          assert.equal(currentOwner.get(label) ?? name,name,k+" source-qualified owner "+label);
          currentOwner.set(label,name);
          const table = i===0 ? "reported-fee-collections" : "fee-account-figures";
          const measures = sourcesByKey.get(key(name,fy,label,table));
          assert.ok(measures,k+" source "+label);
          if (i===1) assert.ok(measures.has("total_fees_collected"),k+" fund collection "+label);
          if (i===2) assert.ok(!measures.has("total_fees_collected"),k+" other fund is not collection "+label);
        }
      }
      assert.equal(t[4],r.pra_ledger==="1",k+" ledger flag");
      assert.equal(t[5],r.status,k+" release evidence status");
      const actual = t[0].length ? "collections" : t[1].length ? "fund collections" : t[2].length ? "other fund figures" :
        t[4] ? "ledger" : t[3] ?? t[5];
      assert.equal(t[5],actual,k+" evidence priority");
      if (!(t[0].length || t[1].length || t[2].length || t[4] || t[3]))
        assert.ok(["open","before","no fees"].includes(t[5]),k+" absent collection evidence");
      statusCounts.set(t[5],(statusCounts.get(t[5])||0)+1);
    }
  }
  const currentCoverage=municipalReleaseCoverage(current,all,coverage.years,all,coverage.years);
  assert.ok(currentCoverage,"complete current municipal evidence tally");
  for (const [status,count] of statusCounts) assert.equal(currentCoverage.total[status],count,"current tally "+status);
  assert.equal(currentCoverage.total.strict,(statusCounts.get("collections")||0)+(statusCounts.get("fund collections")||0),
    "strict collection years use only the two collection categories");
  assert.equal(currentCoverage.total.applicable,currentRows.length-(statusCounts.get("before")||0));
  console.log("Pinned inventory concordance and current municipal evidence verified:",currentCoverage.total.strict+"/"+currentCoverage.total.applicable,
    "collection years; "+sourceRows.length+" source ledger references.");
}

// A city or county can have evidence outside the annual collection totals.
// Its source link must remain usable even when every annual row is open.
{
  const review = {reports:[{group:"municipal", agency:"Example city", names:["City of Example"], processed:[]}],
    nonposting:[], openEvidence:[{agency:"Example city", county:"Orange", year:"2024-25",
      source:"Planning cost recovery only.", label:"Budget", url:"https://example.org/budget.pdf#page=23"}]};
  const snapshot = data();
  snapshot.counties = ["Orange"];
  const d = applyReviewed(snapshot, review);
  assert.deepEqual(d.agencies[0][7], ["City of Example"]);
  assert.equal(d.agencies[0][4] | d.agencies[0][5], 0);
  assert.deepEqual(d.openEvidence, review.openEvidence);
  assert.deepEqual(d.nonposting, []);
}
