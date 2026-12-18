// node tests/payments.test.mjs
import assert from "node:assert/strict";
import { parsePermits, orderRows, permitDateLabel } from "../lib/payments.js";

const head = "agency,fiscal_year,development_type,measure,permits,median_usd,p25_usd,p75_usd,min_usd,max_usd,types_as_printed,fees_counted,source_sha256";
const by = parsePermits([head,
  "City of A,2024-25,Nonresidential,paid,2,9000.00,8000.00,10000.00,7000.00,11000.00,COMMERCIAL,Impact fees,aa",
  "City of A,2024-25,Single family,paid,10,30000.00,29000.00,31000.00,1000.00,40000.00,SFR,Impact fees,aa",
  "City of A,,Single family,paid,1,500.00,500.00,500.00,500.00,500.00,SFR,Impact fees,aa",
  "City of A,2023-24,Single family,paid,4,28000.00,27000.00,29000.00,26000.00,30000.00,SFR,Impact fees,aa",
].join("\n") + "\n");
const rows = orderRows(by.get("City of A"));
assert.deepEqual(rows.map((r) => [r.type, r.fy]), [
  ["Single family", "2023-24"], ["Single family", "2024-25"], ["Single family", ""], ["Nonresidential", "2024-25"]]);
assert.equal(rows[1].median, 30000);
assert.throws(() => parsePermits("agency\nX\n"), /missing columns/);
const dated = (measure, basis, year = "2024-25") => parsePermits(
  head + ",date_basis,date_field\n" +
  `City of A,${year},Single family,${measure},2,90,80,100,70,110,SFR,Park fees,aa,${basis},Source date\n`
).get("City of A")[0];
assert.equal(permitDateLabel(dated("paid amount by issue date", "issue_date")), "Permit issue");
assert.equal(permitDateLabel(dated("charged", "application_date")), "Application");
assert.equal(permitDateLabel(dated("paid", "payment_date")), "Payment");
assert.equal(permitDateLabel(dated("charged", "undated", "")), "Undated");
assert.equal(permitDateLabel(dated("transaction activity", "transaction_date")), "Transaction");
assert.equal(permitDateLabel(rows[0]), "Unspecified");
for (const basis of ["charge_date", "record_date", "issue_date", "application_date", "transaction_date", "undated"])
  assert.throws(() => dated("paid", basis), /Inconsistent permit date/);
assert.throws(() => dated("charged", "undated"), /Inconsistent permit date/);
assert.throws(() => dated("paid", "payment_date", ""), /Inconsistent permit date/);
console.log("permits ok");

const { filterPermitCharges, permitChargeOptions } = await import("../lib/payments.js");
const { initialSelection, selectionToRaw } = await import("../lib/filter-box.js");
const rowsForCharge = [
  {agency:"City of Waterford", type:"Single family", typesAsPrinted:"NEWSFR", measure:"charged"},
  {agency:"City of Waterford", type:"Nonresidential", typesAsPrinted:"NEWCOMM; RETAIL", measure:"charged"},
  {agency:"City of Waterford", type:"Nonresidential, type not printed", typesAsPrinted:"COMP permit", measure:"charged"},
  {agency:"City of Waterford", type:"Multifamily or attached", typesAsPrinted:"Commercial Multiples Permit", measure:"charged"},
  {agency:"City of Waterford", type:"Nonresidential", typesAsPrinted:"Commercial Permit", measure:"paid"},
  {agency:"City of Waterford", type:"Nonresidential", typesAsPrinted:"Commercial Permit", measure:"transaction activity"},
  {agency:"City of Waterford", type:"Nonresidential", typesAsPrinted:"Commercial Permit", measure:"paid amount by issue date"},
  {agency:"City of Waterford", type:"Mixed types", typesAsPrinted:"", measure:"charged"},
];
const tree = permitChargeOptions(rowsForCharge);
assert.deepEqual(tree.map(x => [x.value, x.count]), [["residential",1], ["nonresidential",2], ["mixed",1], ["unknown",1]]);
assert.deepEqual(filterPermitCharges(rowsForCharge, "nonresidential").map(r => r.typesAsPrinted), ["NEWCOMM; RETAIL", "COMP permit"]);
assert.equal(filterPermitCharges(rowsForCharge, "nonresidential/commercial").length, 1);
assert.equal(filterPermitCharges(rowsForCharge, "nonresidential|nonresidential/commercial").length, 2);
assert.equal(filterPermitCharges(rowsForCharge, "unknown/ambiguous")[0].typesAsPrinted, "Commercial Multiples Permit");
assert.equal(selectionToRaw({tree:true}, tree, initialSelection({tree:true}, tree, "nonresidential")), "nonresidential");
assert.equal(selectionToRaw({tree:true}, tree, initialSelection({tree:true}, tree, "nonresidential/commercial")), "nonresidential/commercial");
if (process.argv[2]) {
  const { readFileSync } = await import("node:fs");
  const actual = parsePermits(readFileSync(process.argv[2], "utf8"));
  const charged = filterPermitCharges([...actual.values()].flat(), "");
  assert.equal(charged.length, 100);
  assert.equal(new Set(charged.map(r => r.agency)).size, 5);
  assert.equal(charged.reduce((n, r) => n + r.permits, 0), 6186);
  assert.equal(charged.filter(r => r.leaf === "nonresidential/commercial").length, 10);
  assert.equal(charged.filter(r => r.leaf === "unknown/ambiguous").length, 1);
}
console.log("Assessed permit land-use filter checks passed.");

const { parseAssessments } = await import("../lib/payments.js");
const waterford = {
  schema_version: 1,
  rows: ["NEWSFR","NEWMFR","NEWCOMM"].map((code,i) => ({
    agency: "City of Waterford", fiscal_year: "2024-25", measure: "charged on permit", date_basis: "issue_date",
    land_use_source_field: "Code", land_use_label_as_printed: code, assessment_line_count: i+1, assessed_cents: i+100,
  })),
};
const assessment = parseAssessments(JSON.stringify(waterford)).get("City of Waterford");
assert.deepEqual(assessment.map(r => [r.parent, r.leaf, r.source]), [
  ["residential", "residential/single-family", "NEWSFR"],
  ["residential", "residential/multifamily-attached", "NEWMFR"],
  ["nonresidential", "nonresidential/commercial", "NEWCOMM"],
]);
assert.throws(() => parseAssessments(JSON.stringify({...waterford,rows:[{...waterford.rows[0], measure:"paid"}]})), /Invalid/);
if (process.argv[3]) {
  const { readFileSync } = await import("node:fs");
  const exact = parseAssessments(readFileSync(process.argv[3], "utf8")).get("City of Waterford");
  assert.equal(exact.reduce((n, r) => n + r.count, 0), 406);
  assert.equal(exact.filter(r => r.leaf === "nonresidential/commercial").reduce((n, r) => n + r.count, 0), 38);
  assert.equal(exact.filter(r => r.leaf === "residential/single-family").reduce((n, r) => n + r.count, 0), 336);
  assert.equal(exact.filter(r => r.leaf === "residential/multifamily-attached").reduce((n, r) => n + r.count, 0), 32);
}
console.log("Assessed fee-line evidence heading checks passed.");


const { sortAssessmentRows } = await import("../lib/payments.js");
const example = [
  { tag: "Unavailable", median: null, cents: null },
  { tag: "Zoning", median: 12, cents: 300 },
  { tag: "Verified zero", median: 0, cents: 0 },
  { tag: "Access", median: 12, cents: 301 },
  { tag: "Three", median: 3, cents: 299 },
];
const names = (key, order) => sortAssessmentRows(example, key, order).map(row => row.tag);
assert.deepEqual(names("median", "low"), ["Verified zero", "Three", "Access", "Zoning", "Unavailable"]);
assert.deepEqual(names("median", "high"), ["Access", "Zoning", "Three", "Verified zero", "Unavailable"]);
assert.deepEqual(names("cents", "high"), ["Access", "Zoning", "Three", "Verified zero", "Unavailable"]);
assert.deepEqual(names("cents", "low"), ["Verified zero", "Three", "Zoning", "Access", "Unavailable"]);
assert.equal(sortAssessmentRows(example, "median", ""), example);
const sourceAmounts = parsePermits(head + "\n" +
  "City of A,2024-25,Single family,charged,2,,0,,,,SFR,Park fees,aa\n").get("City of A")[0];
assert.equal(sourceAmounts.median, null);
assert.equal(sourceAmounts.p25, 0);
console.log("Permit charge high/low sort: missing last, true zero retained, stable label ties.");

const fields = [
  { tag: "Unspecified", dateBasis: "", permits: null },
  { tag: "Single family", dateBasis: "issue_date", permits: 0 },
  { tag: "Multifamily", dateBasis: "application_date", permits: 2 },
];
for (const [direction, tags] of [
  ["low", ["Multifamily", "Single family", "Unspecified"]],
  ["high", ["Single family", "Multifamily", "Unspecified"]],
]) assert.deepEqual(sortAssessmentRows(fields, "date", direction,
  (r) => r.dateBasis && permitDateLabel(r)).map((r) => r.tag), tags);
assert.deepEqual(sortAssessmentRows(fields, "permits", "low").map((r) => r.tag),
  ["Single family", "Multifamily", "Unspecified"]);
console.log("Permit table extra fields: formatted date labels sort, number zero first, missing last.");
