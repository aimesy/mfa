// node tests/schedules.test.mjs
// Checks for the fee schedule reader (lib/schedules.js) and the Schedules tab
// (lib/schedules-view.js), on synthetic rows and a small stand-in for the DOM.
// When MFA_SCHEDULES_CSV names a fee-schedules.csv, or an mfa-data checkout
// (MFA_DATA_ROOT, or ../mfa-data beside this repository) carries
// data/fee-schedules.csv, it also reads that file against the contract; when
// MFA_SCHEDULES_CONTRACT names schedules-contract.json, it checks the code
// lists here against the contract's.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { toCsv } from "../lib/csv.js";
import { entityTypeLabel, fmtInt, NONE } from "../lib/model.js";
import { facetOptions, boxSummary } from "../lib/filter-box.js";
import { csvText } from "../lib/export.js";
import { categoryLabel, categoryParam, NOT_CLASSIFIED } from "../lib/taxonomy.js";
import { EXAMPLES, EXAMPLES_PATH, filterExample, parseExamples } from "../lib/schedule-examples.js";
import {
  SCHEDULES_PATH, SCHEDULE_COLUMNS, FEE_TYPES, PURPOSES, BASES, RATE_STATUSES, LAND_USES, REVIEW_STATUSES,
  NO_BASIS, PURPOSE_CATEGORY, rowProblems, parseSchedules, rateValue, percentRate, displayRate, buildSchedules, groupByPurpose,
  filterSchedules, facetCounts, sortSchedules, evidenceFor, conditionParts, footnoteParts, scheduleStats,
  basisLabel, feeTypeLabel, landUseLabel,
} from "../lib/schedules.js";

// ------------------------------------------------------------ a stand-in DOM

const created = [];
let root = null;
let focused = null;

class FakeNode {
  constructor() { this.parentNode = null; this.childNodes = []; }
  get isConnected() {
    let n = this;
    while (n.parentNode) n = n.parentNode;
    return n === root;
  }
  get textContent() { return this.childNodes.map((c) => c.textContent).join(""); }
  set textContent(v) {
    for (const c of this.childNodes) c.parentNode = null;
    this.childNodes = [];
    if (v != null && v !== "") this.adopt(new FakeText(String(v)));
  }
  adopt(c) {
    if (c.parentNode) c.parentNode.childNodes.splice(c.parentNode.childNodes.indexOf(c), 1);
    c.parentNode = this;
    this.childNodes.push(c);
  }
  append(...xs) { for (const x of xs) this.adopt(x instanceof FakeNode ? x : new FakeText(String(x))); }
  replaceChildren(...xs) { this.textContent = ""; this.append(...xs); }
}

class FakeText extends FakeNode {
  constructor(s) { super(); this.data = s; }
  get textContent() { return this.data; }
  set textContent(v) { this.data = String(v); }
}

class FakeElement extends FakeNode {
  constructor(tag) {
    super();
    this.tagName = tag.toUpperCase();
    this.attributes = new Map();
    this.dataset = {};
    this.style = {};
    this.listeners = {};
    this.value = "";
    created.push(this);
  }
  setAttribute(k, v) { this.attributes.set(k, String(v)); }
  getAttribute(k) { return this.attributes.has(k) ? this.attributes.get(k) : null; }
  hasAttribute(k) { return this.attributes.has(k); }
  removeAttribute(k) { this.attributes.delete(k); }
  get classList() {
    return {
      contains:k=>this.classes.includes(k),
      toggle:(k,flag)=>{
        const names=new Set(this.classes);
        if(flag ?? !names.has(k)) names.add(k);
        else names.delete(k);
        this.setAttribute("class",[...names].join(" "));
        return names.has(k);
      },
    };
  }
  get id() { return this.getAttribute("id") || ""; }
  get classes() { return (this.getAttribute("class") || "").split(/\s+/).filter(Boolean); }
  get children() { return this.childNodes.filter((c) => c instanceof FakeElement); }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  fire(type) {
    const ev = { type, target: this, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    for (const fn of this.listeners[type] || []) fn(ev);
    return ev;
  }
  focus() { focused = this; }
  setSelectionRange() {}
  scrollTo() { this.scrolled = (this.scrolled || 0) + 1; }
  set innerHTML(v) { throw new Error("innerHTML was set"); }
  set outerHTML(v) { throw new Error("outerHTML was set"); }
  insertAdjacentHTML() { throw new Error("insertAdjacentHTML was called"); }
}

function walk(node, out = []) {
  for (const c of node.childNodes) {
    if (c instanceof FakeElement) {
      out.push(c);
      walk(c, out);
    }
  }
  return out;
}
const find = (node, pred) => walk(node).filter(pred);
const byClass = (node, cls) => find(node, (e) => e.classes.includes(cls));
const byTag = (node, tag) => find(node, (e) => e.tagName === tag.toUpperCase());
const byId = (node, id) => find(node, (e) => e.id === id)[0] || null;
const texts = (nodes) => nodes.map((n) => n.textContent);

globalThis.Node = FakeNode;
globalThis.document = {
  createElement: (tag) => new FakeElement(tag),
  createElementNS: (_ns, tag) => new FakeElement(tag),
  getElementById: (id) => (root ? byId(root, id) : null),
};

const settle = () => new Promise((r) => setTimeout(r, 0));

// The view module reads document and Node when it renders, so it is loaded
// after the stand-in is in place.
const { renderSchedules, resetSchedules, exportSchedules, NOT_PUBLISHED, SELECTION_KEYS, SELECTION_PARTS } = await import("../lib/schedules-view.js");

// ------------------------------------------------------------ fixtures

const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);

function row(over = {}) {
  const base = Object.fromEntries(SCHEDULE_COLUMNS.map((c) => [c, ""]));
  return {
    ...base,
    schedule_row_id: "alpha-p3-001",
    agency: "City of Alpha",
    agency_as_printed: "CITY OF ALPHA",
    entity_type: "city",
    county: "Example",
    fee_program: "Park Facilities Fee",
    normalized_fee_type: "development_impact_fee",
    purpose_category: "parks",
    basis: "per_dwelling_unit",
    unit_as_printed: "per unit",
    rate: "1200.50",
    rate_as_printed: "$1,200.50",
    land_use_class: "residential_single_family",
    land_use_as_printed: "Single Family Detached",
    rate_status: "adopted",
    effective_date: "2030-07-01",
    date_as_printed: "Effective July 1, 2030",
    statutory_authority: "Government Code 66000 et seq.",
    authority_page: "2",
    table_as_printed: "Table 1 Fee Schedule",
    source_id: "alpha-fee-schedule",
    source_sha256: SHA_A,
    official_source_url: "https://example.org/alpha/fees.pdf",
    physical_pdf_page: "3",
    printed_page: "Page 3",
    row_as_printed: "Single Family Detached $1,200.50 per unit",
    review_status: "unreviewed",
    ...over,
  };
}

const ROWS = [
  row(),
  row({
    schedule_row_id: "alpha-p3-002", fee_program: "Storm Drain Fee", purpose_category: "drainage", basis: "per_acre",
    unit_as_printed: "per net acre", rate: "", rate_as_printed: "N/A", land_use_class: "industrial",
    land_use_as_printed: "Industrial", row_as_printed: "Industrial N/A", applicability_conditions: "Zone 1; Outside the plan area",
    footnote_as_printed: "First note | Second note", table_as_printed: "Table 2",
  }),
  row({
    schedule_row_id: "alpha-p4-001", fee_program: "Traffic Fee", purpose_category: "transportation", basis: "",
    unit_as_printed: "", rate: "300", rate_as_printed: "$300", land_use_class: "", land_use_as_printed: "Other",
    row_as_printed: "Other $300", physical_pdf_page: "4", effective_date: "", date_as_printed: "",
  }),
  row({
    schedule_row_id: "beta-p5-001", agency: "Beta Water District", agency_as_printed: "Beta Water District",
    entity_type: "special_district", county: "", fee_program: "Capacity Charge", normalized_fee_type: "capacity_charge",
    purpose_category: "water", basis: "per_meter_size", unit_as_printed: "per meter", rate: "0", rate_as_printed: "$0",
    land_use_class: "", land_use_as_printed: "", applicability_conditions: "3/4 inch meter", row_as_printed: "3/4\" $0",
    effective_date: "2029-01-01", date_as_printed: "January 1, 2029", source_id: "", source_sha256: SHA_B,
    official_source_url: "https://example.org/beta/report.pdf", physical_pdf_page: "5", printed_page: "",
    fund: "Fund 100", statutory_authority: "Section 66013", authority_page: "1",
  }),
  row({
    schedule_row_id: "gamma-p1-001", agency: "<img src=x onerror=alert(1)>", entity_type: "school_district",
    fee_program: "<b>School Fee</b>", normalized_fee_type: "school_facilities_fee", purpose_category: "schools",
    basis: "per_square_foot", rate: "5.17", rate_as_printed: "$5.17", row_as_printed: "<script>x</script> $5.17",
    source_id: "", source_sha256: "c".repeat(64), official_source_url: "", physical_pdf_page: "1",
    statutory_authority: "", authority_page: "",
  }),
];

const csvOf = (rows, columns = SCHEDULE_COLUMNS) => toCsv(columns, rows);

const CATEGORY_ROWS = [
  ...ROWS.slice(0, 3),
  row({ schedule_row_id: "alpha-p3-003", fee_program: "Fire Fee", purpose_category: "fire",
    rate: "25.25", rate_as_printed: "$25.25", row_as_printed: "Single Family Detached $25.25 per unit" }),
];
const CATEGORY_EXAMPLES_CSV = `agency,example,row_type,fee_program,schedule_row_id,amount,total,complete,how
City of Alpha,detached_house,line,Park Facilities Fee,alpha-p3-001,1200.50,,,Reviewed example amount
City of Alpha,detached_house,line,Storm Drain Fee,alpha-p3-002,,,,
City of Alpha,detached_house,line,Traffic Fee,alpha-p4-001,300.25,,,Reviewed example amount
City of Alpha,detached_house,line,Fire Fee,alpha-p3-003,25.25,,,Reviewed example amount
City of Alpha,detached_house,total,,,,1526.00,no,
City of Alpha,townhome,line,Park Facilities Fee,alpha-p3-001,700.25,,,Reviewed example amount
City of Alpha,townhome,line,Traffic Fee,alpha-p4-001,100.25,,,Reviewed example amount
City of Alpha,townhome,line,Fire Fee,alpha-p3-003,30.50,,,Reviewed example amount
City of Alpha,townhome,total,,,,831.00,yes,
City of Alpha,apartment,line,Park Facilities Fee,alpha-p3-001,400.25,,,Reviewed example amount
City of Alpha,apartment,line,Traffic Fee,alpha-p4-001,50.25,,,Reviewed example amount
City of Alpha,apartment,line,Fire Fee,alpha-p3-003,15.25,,,Reviewed example amount
City of Alpha,apartment,total,,,,465.75,yes,
`;

// ------------------------------------------------------------ the contract

{
  assert.equal(SCHEDULES_PATH, "data/fee-schedules.csv");
  assert.equal(new Set(SCHEDULE_COLUMNS).size, SCHEDULE_COLUMNS.length);
  for (const r of ROWS) assert.deepEqual(rowProblems(r), [], r.schedule_row_id);

  const problems = (over) => rowProblems(row(over));
  assert.deepEqual(problems({ agency: " " }), ["agency is empty"]);
  for (const text of ["25%", "25 percent", "25"]) {
    const pct = {basis:"percent_of_fee",rate:"25",rate_as_printed:text,unit_as_printed:"of single-family fee",row_as_printed:"ADU 25 percent"};
    pct.row_as_printed = "ADU " + text + " of single-family fee";
    assert.deepEqual(problems(pct), []);
    assert.equal(percentRate(pct), true);
    assert.match(displayRate(pct), /^25(%| percent)$/);
    assert.ok(problems({...pct,rate:"0.25"}).includes("rate does not match rate_as_printed"));
    assert.ok(problems({...pct,rate_as_printed:"$25"}).includes("rate does not match rate_as_printed"));
  }
  for (const [printed, rate] of [["1/4%","0.25"],["1/2%","0.5"],["1/2 percent","0.5"],["one-half of one percent","0.5"],["one-half percent","0.5"],["one and one-half percent","1.5"],
      ["one percent","1"],["seventy-five percent","75"],
      ["ninety percent","90"],["sixty percent","60"],["fifty percent","50"]]) {
    const entry = {basis:"percent_of_fee", unit_as_printed:"of base rate", rate, rate_as_printed:printed,
      row_as_printed:printed + " of base rate"};
    assert.deepEqual(problems(entry), []);
    assert.equal(displayRate(entry), printed);
    assert.ok(problems({...entry, rate:"0.01"}).includes("rate does not match rate_as_printed"));
    assert.ok(problems({...entry, basis:"per_acre", unit_as_printed:"per acre"}).includes("rate does not match rate_as_printed"));
  }
  for (const printed of ["1/4","1/0%","half percent","ninety ten percent","1/4% plus surcharge"]) {
    assert.ok(problems({basis:"percent_of_valuation", rate:"0.25", rate_as_printed:printed, row_as_printed:printed})
      .includes("rate does not match rate_as_printed"));
  }
  assert.equal(displayRate({basis:"percent_of_valuation",rate:"7",rate_as_printed:"7",unit_as_printed:""}),"7%");
  const acreage = {basis:"acres_per_resident", unit_as_printed:"per resident", rate:"0.005",
    rate_as_printed:".005", row_as_printed:".005 × land value per acre × projected population"};
  assert.deepEqual(problems(acreage), []);
  assert.equal(displayRate(acreage), ".005");
  const factor = {basis:"multiplier_of_valuation", rate:"0.0085", rate_as_printed:"0.0085",
    unit_as_printed:"X construction cost valuation", row_as_printed:"0.0085 X construction cost valuation"};
  assert.deepEqual(problems(factor), []);
  assert.equal(displayRate(factor), "0.0085");
  const belvedere = {...factor, rate:"0.0075", rate_as_printed:".0075",
    unit_as_printed:"of total valuation", row_as_printed:"6 Road Impact Fee .0075 of total valuation N"};
  assert.deepEqual(problems(belvedere), []);
  assert.equal(displayRate(belvedere), ".0075");
  for (const printed of ["$0.0085", "0.0085%"]) {
    assert.ok(problems({...factor, rate_as_printed:printed, row_as_printed:printed + " X construction cost valuation"})
      .includes("rate does not match rate_as_printed"));
  }
  const perGrossAcre = {basis:"square_feet_per_gross_acre", unit_as_printed:"sq ft per gross acre",
    rate:"1250", rate_as_printed:"1,250", row_as_printed:"1,250 sq ft per gross acre"};
  assert.deepEqual(problems(perGrossAcre), []);
  assert.equal(displayRate(perGrossAcre), "1,250");
  assert.ok(problems({...perGrossAcre, rate_as_printed:"$1,250", row_as_printed:"$1,250 per gross acre"}).includes("rate does not match rate_as_printed"));
  const perHome = {basis:"acres_per_dwelling_unit", unit_as_printed:"per dwelling unit", rate:"0.0298",
    rate_as_printed:".0298", row_as_printed:"Single family .0298"};
  assert.deepEqual(problems(perHome), []);
  assert.equal(displayRate(perHome), ".0298");
  for (const [printed, rate] of [["3.0","3.0"],["Three","3"],["five","5"],["4.26","4.26"]]) {
    const area = {basis:"acres_per_1000_residents", unit_as_printed:"acres per 1,000 persons", rate,
      rate_as_printed:printed, row_as_printed:printed + " acres per 1,000 persons"};
    assert.deepEqual(problems(area), []);
    assert.equal(displayRate(area), printed);
    assert.ok(problems({...area, rate:"0.003"}).includes("rate does not match rate_as_printed"));
  }
  assert.deepEqual(problems({...acreage, rate_as_printed:"Five thousandths", row_as_printed:"Five thousandths of an acre per person"}), []);
  for (const text of ["$0.005", ".005%", "0.5", "five cents"]) {
    assert.ok(problems({...acreage, rate_as_printed:text, row_as_printed:text}).includes("rate does not match rate_as_printed"));
  }
  const value = row({basis:"land_value_per_acre", unit_as_printed:"per acre", rate:"2500000", rate_as_printed:"$2.5 million", row_as_printed:"$2.5 million per acre"});
  assert.deepEqual(rowProblems(value), []);
  assert.equal(displayRate(value), "$2.5 million");
  for (const patch of [{basis:"per_acre"}, {rate:"2.5"}, {rate_as_printed:"$25 million"}])
    assert.ok(rowProblems({...value, ...patch}).includes("rate does not match rate_as_printed"));
  assert.equal(displayRate({basis:"per_dwelling_unit",rate:"7",rate_as_printed:"$7",unit_as_printed:"each"}),"$7");
  for (const [text, amount] of [["one thousand nine hundred ninety three dollars and six cents", "1993.06"],
    ["three thousand seven hundred twenty-four dollars and fourteen cents", "3724.14"],
    ["thirty-six dollars", "36"], ["nine dollars and twenty-two cents", "9.22"],
    ["one thousand dollars", "1000"], ["two hundred dollars", "200"], ["one dollar and one cent", "1.01"]]) {
    const r = {rate:amount,rate_as_printed:text,row_as_printed:"Fee of " + text};
    assert.deepEqual(problems(r), []);
    assert.equal(displayRate(r), text);
    assert.ok(problems({...r, rate:"10"}).includes("rate does not match rate_as_printed"));
  }
  for (const text of ["dollars", "two cents", "hundred dollars", "one dollar and thirty cents extra",
    "two thousand five hundred six seven dollars", "twenty-four dollars per hundred dollars",
    "one dollar and one hundred cents"]) {
    assert.ok(problems({rate:"1",rate_as_printed:text,row_as_printed:text}).includes("rate does not match rate_as_printed"));
  }
  const zero = {rate:"0", rate_as_printed:"-0-", row_as_printed:"Park development -0-"};
  assert.deepEqual(problems(zero), []);
  assert.deepEqual(problems({...zero,rate:"1"}), ["rate does not match rate_as_printed"]);
  assert.deepEqual(problems({...zero,rate_as_printed:"-"}), ["rate does not match rate_as_printed"]);
  const cents = {rate:"0.50", rate_as_printed:"$.50", row_as_printed:"Residential $.50 per sq. ft."};
  assert.deepEqual(problems(cents), []);
  for (const [text, rate] of [["20.3¢", "0.203"], ["4.0¢", "0.040"], ["1¢", "0.01"], ["100¢", "1.00"], ["129.2 ¢", "1.292"]]) {
    const printed = { rate, rate_as_printed:text, row_as_printed:"Commercial " + text };
    assert.deepEqual(problems(printed), []);
    assert.deepEqual(problems({...printed, rate:text.split("¢")[0].trim()}), ["rate does not match rate_as_printed"]);
  }
  // Lakewood Ordinance 75-13 § 7331 spells out the cents unit.
  const peak = {basis:"per_other_unit", rate:"0.15", rate_as_printed:"15 cents",
    unit_as_printed:"per gallon per day", row_as_printed:"at the rate of 15 cents per gallon per day."};
  assert.deepEqual(problems(peak), []);
  assert.equal(displayRate(peak), "15 cents");
  for (const rate of ["15", "0.015", "0.150", "0.16"])
    assert.deepEqual(problems({...peak, rate}), ["rate does not match rate_as_printed"]);
  for (const text of ["$15 cents", "15%", "15, cents", "15 cents.", "15 cents / 20 cents",
    "15 cents, $8", "0.15 cents", "15 cents per day", "fifteen cents", "15cents"]) {
    assert.deepEqual(problems({...peak, rate_as_printed:text, row_as_printed:text}),
      ["rate does not match rate_as_printed"]);
  }
  assert.deepEqual(problems({rate:"0.203", rate_as_printed:"$20.3¢", row_as_printed:"Rate $20.3¢"}), ["rate does not match rate_as_printed"]);
  assert.deepEqual(problems({rate:"0.33", rate_as_printed:"$.33", row_as_printed:"Commercial $.33"}), []);
  for (const rate of ["50", "0.5", "0.51", "00.50"]) {
    assert.deepEqual(problems({...cents, rate}), ["rate does not match rate_as_printed"]);
  }
  assert.deepEqual(problems({...cents, row_as_printed:"Residential $0.50 per sq. ft."}),
    ["rate_as_printed is not inside row_as_printed"]);
  assert.deepEqual(problems({ rate: "1300.50" }), ["rate does not match rate_as_printed"]);
  assert.deepEqual(problems({ rate: "1,200.50" }), ["rate is not a decimal amount"]);
  assert.deepEqual(problems({ rate: "", rate_as_printed: "" }), ["rate_as_printed is empty"]);
  assert.deepEqual(problems({ row_as_printed: "Single Family Detached per unit" }), ["rate_as_printed is not inside row_as_printed"]);
  // Spacing inside the printed row does not matter; the characters do.
  assert.deepEqual(problems({ row_as_printed: "Single Family Detached $ 1,200.50 per unit" }), []);
  assert.deepEqual(problems({ basis: "" }), []);
  assert.deepEqual(problems({ land_use_class: "" }), []);
  assert.deepEqual(problems({ basis: "per_unicorn" }), ['basis "per_unicorn" is not a known code']);
  assert.deepEqual(problems({ normalized_fee_type: "tax" }), ['normalized_fee_type "tax" is not a known code']);
  assert.deepEqual(problems({ purpose_category: "" }), ["purpose_category is empty"]);
  assert.deepEqual(problems({ entity_type: "City" }), ["entity_type is not a code"]);
  assert.deepEqual(problems({ effective_date: "2030-13-01" }), ["effective_date is not a date"]);
  assert.deepEqual(problems({ end_date: "July 2031" }), ["end_date is not a date"]);
  assert.deepEqual(problems({ date_as_printed: "" }), ["effective_date has no date_as_printed"]);
  assert.deepEqual(problems({ physical_pdf_page: "0" }), ["physical_pdf_page is not a page number"]);
  assert.deepEqual(problems({ authority_page: "" }), ["statutory_authority has no authority_page"]);
  assert.deepEqual(problems({ source_sha256: SHA_A.toUpperCase() }), ["source_sha256 is not a SHA-256 hash"]);
  assert.deepEqual(problems({ official_source_url: "javascript:alert(1)" }), ["official_source_url is not a web address"]);
  assert.deepEqual(problems({ source_id: "../alpha" }), ["source_id is not an identifier"]);
  assert.deepEqual(problems({ review_status: "approved" }), ['review_status "approved" is not a known code']);
}

// Parsing: missing columns stop the file; bad and repeated rows are set aside.
{
  const short = SCHEDULE_COLUMNS.filter((c) => c !== "review_status" && c !== "fund");
  assert.throws(() => parseSchedules(csvOf(ROWS, short)), /missing columns: fund, review_status/);

  const extra = [...SCHEDULE_COLUMNS, "reviewer_note"];
  assert.equal(parseSchedules(csvOf(ROWS.map((r) => ({ ...r, reviewer_note: "x" })), extra)).rows.length, ROWS.length);

  const bad = [...ROWS, { ...ROWS[0] }, row({ schedule_row_id: "alpha-p9-001", rate: "12" })];
  const { rows, rejected } = parseSchedules(csvOf(bad));
  assert.equal(rows.length, ROWS.length);
  assert.deepEqual(rows.map((r) => r.fee_category), ["parks/", "water/stormwater", "transport/", "water/supply", "schools/"]);
  assert.deepEqual(rejected, [
    { id: "alpha-p3-001", problems: ["schedule_row_id repeats an earlier row"] },
    { id: "alpha-p9-001", problems: ["rate does not match rate_as_printed"] },
  ]);
  const unknownPurpose = row({ schedule_row_id: "alpha-unmapped", fee_program: "Water Fee", purpose_category: "unmapped" });
  const unmapped = parseSchedules(csvOf([unknownPurpose]));
  assert.deepEqual(unmapped.rows, [], "the fee name cannot supply a category when the release purpose is unknown");
  assert.equal(unmapped.rejected[0].id, "alpha-unmapped");
  assert.match(unmapped.rejected[0].problems.join("; "), /no fee category mapping.*City of Alpha: Water Fee/);
  // A quoted comma, quote and line break inside a printed cell survive the round trip.
  const odd = row({ row_as_printed: 'Single Family, "detached"\n$1,200.50' });
  assert.equal(parseSchedules(csvOf([odd])).rows[0].row_as_printed, odd.row_as_printed);
}

// A missing amount is null, never zero; a printed zero is zero.
{
  assert.equal(rateValue(ROWS[0]), 1200.5);
  assert.equal(rateValue(ROWS[1]), null);
  assert.equal(rateValue(ROWS[3]), 0);
  assert.equal(rateValue(row({ rate: "abc" })), null);
  assert.deepEqual(scheduleStats(ROWS), { rows: 5, agencies: 3, documents: 3, priced: 4, unpriced: 1 });
}

// Grouping: agencies by name, purposes in PURPOSES order, programs split by table.
{
  const built = buildSchedules(ROWS);
  assert.deepEqual(built.agencies.map((a) => a.name), ["<img src=x onerror=alert(1)>", "Beta Water District", "City of Alpha"]);
  const alpha = built.byName.get("City of Alpha");
  assert.equal(alpha.rows.length, 3);
  assert.equal(alpha.sources.size, 1);
  assert.deepEqual(alpha.purposes.map((g) => g.purpose), ["parks", "transportation", "drainage"]);
  assert.deepEqual(alpha.purposes.map((g) => g.label), ["Parks", "Transportation", "Drainage"]);

  const split = groupByPurpose([
    row({ schedule_row_id: "1", table_as_printed: "Table 1" }),
    row({ schedule_row_id: "2", table_as_printed: "Table 2" }),
    row({ schedule_row_id: "3", table_as_printed: "Table 1" }),
    row({ schedule_row_id: "4", purpose_category: "fire", fee_program: "Fire Fee" }),
  ]);
  assert.deepEqual(split.map((g) => g.purpose), ["parks", "fire"]);
  assert.deepEqual(split[0].programs.map((p) => [p.table, p.rows.map((r) => r.schedule_row_id)]), [["Table 1", ["1", "3"]], ["Table 2", ["2"]]]);
  assert.equal(split[1].programs[0].feeType, "development_impact_fee");
}

// Statewide filters, facets and sorting.
{
  const ids = (rows) => rows.map((r) => r.schedule_row_id);
  assert.deepEqual(ids(filterSchedules(ROWS, {})), ids(ROWS));
  assert.deepEqual(ids(filterSchedules(ROWS, { type: "capacity_charge" })), ["beta-p5-001"]);
  assert.deepEqual(ids(filterSchedules(ROWS, { basis: "per_acre" })), ["alpha-p3-002"]);
  assert.deepEqual(ids(filterSchedules(ROWS, { basis: NO_BASIS })), ["alpha-p4-001"]);
  assert.deepEqual(ids(filterSchedules(ROWS, { purpose: "schools" })), ["gamma-p1-001"]);
  assert.deepEqual(ids(filterSchedules(ROWS, { status: "proposed" })), []);
  assert.deepEqual(ids(filterSchedules(ROWS, { q: "alpha zone" })), ["alpha-p3-002"]);
  assert.deepEqual(ids(filterSchedules(ROWS, { q: "single family" })), ["alpha-p3-001", "gamma-p1-001"]);
  assert.deepEqual(ids(filterSchedules(ROWS, { q: "meter" })), ["beta-p5-001"]);

  // Several values joined by "|": any of them matches, and filters combine.
  assert.equal(NO_BASIS, NONE);
  assert.deepEqual(ids(filterSchedules(ROWS, { type: "capacity_charge|school_facilities_fee" })), ["beta-p5-001", "gamma-p1-001"]);
  assert.deepEqual(ids(filterSchedules(ROWS, { basis: `per_acre|${NO_BASIS}` })), ["alpha-p3-002", "alpha-p4-001"]);
  assert.deepEqual(ids(filterSchedules(ROWS, { county: NONE })), ["beta-p5-001"]);
  assert.deepEqual(ids(filterSchedules(ROWS, { county: `${NONE}|Example`, purpose: "water|schools" })), ["beta-p5-001", "gamma-p1-001"]);
  assert.deepEqual(ids(filterSchedules(ROWS, { agencies: "City of Alpha" })), ["alpha-p3-001", "alpha-p3-002", "alpha-p4-001"]);
  assert.deepEqual(ids(filterSchedules(ROWS, { agencies: "City of Alpha|Beta Water District", status: "adopted", q: "storm" })), ["alpha-p3-002"]);
  assert.deepEqual(ids(filterSchedules(ROWS, { type: "capacity_charge" }, { skip: "type" })), ids(ROWS), "skip leaves one filter out");
  assert.deepEqual(ids(filterSchedules(ROWS, { agency: "Beta Water District" })), ids(ROWS), "agency opens a page; it does not filter");

  assert.deepEqual(facetCounts(ROWS, "basis", BASES), [
    { value: "per_dwelling_unit", label: "Per dwelling unit", count: 1 },
    { value: "per_square_foot", label: "Per square foot", count: 1 },
    { value: "per_meter_size", label: "By meter size", count: 1 },
    { value: "per_acre", label: "Per acre", count: 1 },
    { value: "", label: "", count: 1 },
  ]);
  assert.deepEqual(facetCounts(ROWS, "normalized_fee_type", FEE_TYPES).map((f) => f.value),
    ["development_impact_fee", "capacity_charge", "school_facilities_fee"]);

  const rates = (rows) => rows.map((r) => r.rate_as_printed);
  assert.deepEqual(rates(sortSchedules(ROWS, { col: "rate", dir: "asc" })), ["$0", "$5.17", "$300", "$1,200.50", "N/A"]);
  assert.deepEqual(rates(sortSchedules(ROWS, { col: "rate", dir: "desc" })), ["$1,200.50", "$300", "$5.17", "$0", "N/A"]);
  assert.deepEqual(ids(sortSchedules(ROWS, { col: "date", dir: "desc" })),
    ["alpha-p3-001", "alpha-p3-002", "gamma-p1-001", "beta-p5-001", "alpha-p4-001"]);
  assert.deepEqual(ids(sortSchedules(ROWS, { col: "agency", dir: "asc" })),
    ["gamma-p1-001", "beta-p5-001", "alpha-p3-001", "alpha-p3-002", "alpha-p4-001"]);
  const categorized = parseSchedules(csvOf(ROWS)).rows;
  assert.deepEqual(ids(filterSchedules(categorized, { category: "parks|water/stormwater" })), ["alpha-p3-001", "alpha-p3-002"]);
  assert.deepEqual(ids(filterSchedules(categorized, { category: "water" })), ["alpha-p3-002", "beta-p5-001"]);
  assert.deepEqual(ids(sortSchedules(categorized, { col: "category", dir: "asc" })),
    ["beta-p5-001", "alpha-p3-002", "alpha-p4-001", "alpha-p3-001", "gamma-p1-001"]);
  assert.deepEqual(ids(sortSchedules(ROWS, { col: "nonsense" })), ids(sortSchedules(ROWS, { col: "agency", dir: "asc" })));
  const before = ids(ROWS);
  sortSchedules(ROWS, { col: "rate", dir: "desc" });
  assert.deepEqual(ids(ROWS), before, "sorting copies");
}

// Each prototype counts only its included fee lines. A cell without an
// amount contributes no dollars, and it is not a zero if it is the only one.
{
  const { rows } = parseSchedules(csvOf(CATEGORY_ROWS));
  const examples = parseExamples(CATEGORY_EXAMPLES_CSV).get("City of Alpha");
  const detached = examples.get("detached_house");
  const idsFor = (category) => new Set(filterSchedules(rows, { category }).map((r) => r.schedule_row_id));
  const totals = (ids) => EXAMPLES.map(({ id }) => filterExample(examples.get(id), ids).total);
  const lineIds = (ids) => filterExample(detached, ids).lines.map((line) => line.rowId);

  assert.equal(filterExample(detached, undefined), detached, "default keeps the published example");
  assert.deepEqual(totals(undefined), [1526, 831, 465.75]);
  assert.deepEqual(totals(idsFor("")), [1526, 831, 465.75]);
  assert.deepEqual(lineIds(undefined), ["alpha-p3-001", "alpha-p3-002", "alpha-p4-001", "alpha-p3-003"]);

  const withoutTransport = idsFor("parks|safety|water");
  assert.deepEqual(totals(withoutTransport), [1225.75, 730.75, 415.5]);
  assert.deepEqual(lineIds(withoutTransport), ["alpha-p3-001", "alpha-p3-002", "alpha-p3-003"]);

  const onlyTransport = idsFor("transport");
  assert.deepEqual(totals(onlyTransport), [300.25, 100.25, 50.25]);
  assert.deepEqual(lineIds(onlyTransport), ["alpha-p4-001"]);
  assert.deepEqual(totals(idsFor("water/stormwater")), [null, null, null]);
  assert.deepEqual(lineIds(idsFor("water/stormwater")), ["alpha-p3-002"]);
  assert.equal(filterExample({ ...detached, lines: [{ rowId: "free", amount: 0 }] }, new Set(["free"])).total, 0);
}

// Evidence, joined fields and labels.
{
  const has = (id) => id === "alpha-fee-schedule";
  assert.deepEqual(evidenceFor(ROWS[0], has), { sourceId: "alpha-fee-schedule", page: 3, url: "https://example.org/alpha/fees.pdf" });
  assert.deepEqual(evidenceFor(ROWS[0], () => false), { sourceId: "", page: 3, url: "https://example.org/alpha/fees.pdf" });
  assert.deepEqual(evidenceFor(ROWS[3], has), { sourceId: "", page: 5, url: "https://example.org/beta/report.pdf" });
  assert.deepEqual(evidenceFor(row({ physical_pdf_page: "" }), has).page, null);

  assert.deepEqual(conditionParts("Zone 1; Outside the plan area"), ["Zone 1", "Outside the plan area"]);
  assert.deepEqual(conditionParts(""), []);
  assert.deepEqual(footnoteParts("First note | Second note"), ["First note", "Second note"]);

  assert.equal(basisLabel(""), "Basis not printed");
  assert.equal(basisLabel("per_edu"), "Per equivalent unit (EDU, ERU)");
  assert.equal(basisLabel("per_unicorn"), "per_unicorn");
  assert.equal(feeTypeLabel("capacity_charge"), "Capacity charge");
  assert.equal(landUseLabel("residential_adu"), "ADU");
}

// Every purpose lands on a category the Figures filter knows.
{
  assert.deepEqual(Object.keys(PURPOSE_CATEGORY).sort(), PURPOSES.map(([k]) => k).sort());
  for (const [purpose, cat] of Object.entries(PURPOSE_CATEGORY)) {
    assert.notEqual(categoryLabel(cat), NOT_CLASSIFIED, purpose);
    assert.equal(categoryParam(cat), cat, purpose);
  }
  for (const list of [FEE_TYPES, PURPOSES, BASES, RATE_STATUSES, LAND_USES, REVIEW_STATUSES]) {
    assert.equal(new Set(list.map(([k]) => k)).size, list.length);
  }
}

// ------------------------------------------------------------ the tab

function mount(fetchText, over = {}) {
  resetSchedules();
  root = new FakeElement("main");
  const content = new FakeElement("div");
  root.append(content);
  const calls = { rerender: 0, opened: [], selected: [], boxes: [], cols: [] };
  // The filter boxes are app.js's (lib/filter-box.js); these stand-ins keep
  // the specs the tab hands over, with the real counting and summaries.
  const button = (spec, list) => {
    list.push(spec);
    const b = new FakeElement("button");
    b.setAttribute("data-key", spec.key);
    b.textContent = spec.label;
    return b;
  };
  const ctx = {
    filterBoxButton: (spec) => button(spec, calls.boxes),
    colFilterButton: (spec) => button(spec, calls.cols),
    facetOptions,
    boxSummary,
    filterTag: (label, onRemove) => {
      const t = new FakeElement("button");
      t.setAttribute("class", "filter-tag");
      t.textContent = label;
      t.addEventListener("click", onRemove);
      return t;
    },
    fetchText,
    isCurrent: () => true,
    rerender: () => {
      calls.rerender += 1;
      content.replaceChildren();
      renderSchedules(content, ctx);
    },
    openDoc: (id, page) => calls.opened.push([id, page]),
    officialUrl: (raw, page) => (/^https?:\/\//.test(raw || "") ? page ? `${raw}#page=${page}` : raw : null),
    sourceById: new Map([["alpha-fee-schedule", {source_id:"alpha-fee-schedule",source_sha256:SHA_A,
      official_source_url:"https://example.org/alpha/fees.pdf",_pages:6}]]),
    agencyHref: (name) => `?view=schedules&agency=${encodeURIComponent(name)}`,
    ...over,
  };
  return { content, ctx, calls };
}

// Optional calculation metadata matters even when a fee has no dollar amount.
// The original 34-column release and the complete 42-column release both parse;
// searching, raw evidence details, CSV and HTML keep the additional evidence.
{
  const { SCHEDULE_OPTIONAL_COLUMNS, SCHEDULE_EXPORT_COLUMNS } = await import("../lib/schedules.js");
  const fields = { tier_or_band:"East test area", methodology_formula:"appraisal factor times parcel acreage", nexus_study:"Nexus report appendix X", indexing_rule:"ENR July adjustment", exemptions_credits:"Accessory dwelling credit", subtotal_label:"Test subtotal group", subtotal_printed_usd:"100.25", subtotal_components:"3" };
  const formula = row({ schedule_row_id:"alpha-park-formula", rate:"", rate_as_printed:"See appraisal", row_as_printed:"See appraisal", ...fields });
  assert.deepEqual(rowProblems(formula), []);
  const fixture = csvOf([formula], SCHEDULE_EXPORT_COLUMNS);
  const parsed = parseSchedules(fixture);
  assert.deepEqual(parsed.rejected, []);
  assert.equal(parsed.rows.length, 1);
  for (const q of ["east test area", "appraisal factor", "nexus report", "enr july", "accessory dwelling credit", "subtotal group", "100.25"]) {
    assert.equal(filterSchedules(parsed.rows,{q}).length,1,q);
  }
  const { content, ctx } = mount(fetch => Promise.resolve(fixture));
  renderSchedules(content,ctx);
  await settle();
  for (const v of [fields.indexing_rule, fields.nexus_study, fields.exemptions_credits, fields.subtotal_label]) assert.ok(content.textContent.includes(v),v);
  const exported = await exportSchedules(ctx,{page:false});
  assert.equal(exported.rows.length,1);
  for (const k of SCHEDULE_OPTIONAL_COLUMNS) {
    const col = exported.csv.find(c=>c.key===k);
    assert.ok(col, k);
    assert.equal(col.value(exported.rows[0]), fields[k]);
  }
  assert.ok(exported.columns.some(c=>c.label==="Indexing rule" && c.value(exported.rows[0])===fields.indexing_rule));
  assert.ok(exported.columns.some(c=>c.label==="Exemptions and credits" && c.value(exported.rows[0])===fields.exemptions_credits));
}

const fetchOk = (text) => async (p) => {
  assert.equal(p, SCHEDULES_PATH);
  return text;
};

// Before the release carries the file, the tab says so and shows nothing else.
{
  const { content, ctx, calls } = mount(async (p) => { throw new Error(`HTTP 404 reading ${p}`); });
  renderSchedules(content, ctx);
  assert.equal(content.textContent, "Loading fee schedules…");
  await settle();
  assert.equal(calls.rerender, 1);
  assert.deepEqual(texts(byClass(content, "schedules-absent")), [NOT_PUBLISHED]);
  assert.equal(content.textContent, NOT_PUBLISHED);
  assert.equal(byTag(content, "table").length, 0);
  // A later visit reuses the answer instead of asking again.
  content.replaceChildren();
  renderSchedules(content, ctx);
  assert.equal(content.textContent, NOT_PUBLISHED);
  // The download is empty and says why, so a report keeps the tab.
  const x = await exportSchedules(ctx, { page: false });
  assert.deepEqual([x.label, x.rows.length, x.intro, x.empty], ["Schedules", 0, NOT_PUBLISHED, NOT_PUBLISHED]);
}

// Any other failure is shown as one, and the next visit asks again.
{
  let asked = 0;
  const { content, ctx, calls } = mount(async (p) => {
    asked += 1;
    throw new Error(`HTTP 500 reading ${p}`);
  });
  renderSchedules(content, ctx);
  await settle();
  assert.equal(calls.rerender, 0);
  assert.match(content.textContent, /^Failed to load fee schedules: HTTP 500 reading data\/fee-schedules.csv/);
  byTag(content,"button").find(b=>b.textContent==="Retry fee schedules").fire("click");
  await settle();
  assert.equal(asked, 2);
}

// Optional failure leaves printed rates available, distinctly from missing
// historic optional files; a retry fetches only that failed directory.
{
  let schedules=0, examples=0, regional=0;
  const {content,ctx}=mount(async p=>{
    if (p===SCHEDULES_PATH) {schedules++;return csvOf(CATEGORY_ROWS);}
    if(p===EXAMPLES_PATH) {examples++;return examples===1?"unexpected,html\ninvalid,body\n":CATEGORY_EXAMPLES_CSV;}
    if(p==="data/regional-schedules.json") {regional++;return regional===1?'{"bad":true}':'[]';}
    throw Error(`HTTP 404 reading ${p}`);
  });
  renderSchedules(content,ctx);await settle();
  assert.match(content.textContent,/Sample project comparisons could not be loaded/);
  assert.match(content.textContent,/Regional fee schedules directory could not be loaded/);
  assert.equal((await exportSchedules(ctx)).rows.length,CATEGORY_ROWS.length);
  await byTag(content,"button").find(b=>b.textContent==="Retry sample projects").onclick();
  await settle();
  assert.doesNotMatch(content.textContent,/Sample project comparisons could not be loaded/);
  await byTag(content,"button").find(b=>b.textContent==="Retry regional fee schedules").onclick();
  await settle();
  assert.doesNotMatch(content.textContent,/Regional fee schedules directory could not be loaded/);
  assert.deepEqual([schedules,examples,regional],[1,2,2]);
}
{
  const {content,ctx}=mount(async p=>{
    if(p===SCHEDULES_PATH) return csvOf(ROWS);
    throw Error(`HTTP 404 reading ${p}`);
  });
  renderSchedules(content,ctx);await settle();
  assert.doesNotMatch(content.textContent,/Sample project comparisons could not be loaded|Regional fee schedules directory could not be loaded/);
}
// A manifest-listed file returning 404 is not an unpublished release.
{
  const {content,ctx}=mount(async p=>{throw Error(`HTTP 404 reading ${p}`);},{releaseHasFile:async()=>true});
  renderSchedules(content,ctx);await settle();
  assert.match(content.textContent,/Failed to load fee schedules: HTTP 404/);
  assert.ok(byTag(content,"button").some(b=>b.textContent==="Retry fee schedules"));
}
{
  const {content,ctx}=mount(async p=>{
    if(p===SCHEDULES_PATH) return csvOf(ROWS);
    throw Error(`HTTP 404 reading ${p}`);
  },{releaseHasFile:async path=>path===EXAMPLES_PATH});
  renderSchedules(content,ctx);await settle();
  assert.match(content.textContent,/Sample project comparisons could not be loaded/);
  assert.doesNotMatch(content.textContent,/Regional fee schedules directory could not be loaded/);
}
// Debounced search from a removed input cannot overwrite the newer route.
{
  const {content,ctx}=mount(fetchOk(csvOf(ROWS)),{selection:{q:""}});
  renderSchedules(content,ctx);await settle();
  const old=byId(content,"sched-q");old.value="stale search";old.fire("input");
  ctx.selection={agency:"City of Alpha",q:""};content.replaceChildren();renderSchedules(content,ctx);
  await new Promise(r=>setTimeout(r,180));
  assert.equal(byId(content,"sched-q").getAttribute("value"),"");
  assert.doesNotMatch(content.textContent,/stale search/);
}

// A file whose columns do not match is a failure, not an empty schedule.
{
  const { content, ctx } = mount(fetchOk("agency,rate\nX,1\n"));
  renderSchedules(content, ctx);
  await settle();
  assert.match(content.textContent, /^Failed to load fee schedules: fee-schedules\.csv is missing columns: schedule_row_id/);
}

// Statewide view.
{
  const bad = row({ schedule_row_id: "alpha-p9-001", rate: "12" });
  const { content, ctx, calls } = mount(fetchOk(csvOf([...ROWS, bad])));
  renderSchedules(content, ctx);
  await settle();

  assert.deepEqual(texts(byClass(content, "tile-value")), [], "no count tiles: the example table leads");
  assert.match(byClass(content, "schedules-rejected")[0].textContent, /^1 row set aside: they fail the schedule contract/);
  assert.match(byClass(content, "schedules-rejected")[0].textContent, /alpha-p9-001 rate does not match rate_as_printed/);
  assert.equal(byClass(content, "result-bar")[0].textContent, "5 rows · 3 agencies");

  const body = byTag(content, "tbody")[0];
  assert.equal(body.children.length, 5);
  const firstCells = body.children.map((tr) => tr.children[0].textContent);
  assert.deepEqual(firstCells, ["<img src=x onerror=alert(1)>", "Beta Water District", "City of Alpha", "City of Alpha", "City of Alpha"]);

  // Text from the file stays text: no element is ever built from it.
  assert.equal(created.filter((e) => ["IMG", "B", "SCRIPT"].includes(e.tagName)).length, 0);

  // The unpriced cell shows what is printed and is marked as having no amount.
  const unpriced = byClass(content, "sched-unpriced");
  assert.deepEqual(texts(unpriced), ["N/A"]);
  assert.equal(unpriced[0].getAttribute("title"), "Printed text only; no usable numeric rate is recorded.");
  assert.equal(body.children[1].children[4].textContent, "$0");

  // Evidence: the release's copy when it holds the document, else the agency's file at that page.
  const alphaTr = body.children[2];
  const btn = byTag(alphaTr, "button").find((b) => b.classes.includes("pdf-btn"));
  assert.equal(btn.textContent, "p.3");
  btn.fire("click");
  assert.deepEqual(calls.opened, [["alpha-fee-schedule", 3]]);
  const ext = byClass(alphaTr, "ext")[0];
  assert.equal(ext.getAttribute("href"), "https://example.org/alpha/fees.pdf#page=3");
  assert.equal(ext.textContent, "↗");
  const betaTr = body.children[1];
  assert.equal(byTag(betaTr, "button").filter((b) => b.classes.includes("pdf-btn")).length, 0);
  const betaExt = byClass(betaTr, "ext")[0];
  assert.equal(betaExt.getAttribute("href"), "https://example.org/beta/report.pdf");
  assert.equal(betaExt.getAttribute("rel"), "noopener");
  assert.equal(betaExt.textContent, "↗");
  assert.equal(betaExt.getAttribute("aria-label"), "Official source; publisher page unverified");
  assert.ok(betaTr.textContent.includes("Page unverified"));
  assert.equal(byClass(body.children[0], "pdf-btn").length, 0, "no link when there is neither copy nor address");

  // The printed text behind a row.
  const printed = byClass(body.children[3], "sched-printed")[0];
  assert.deepEqual(texts(byTag(printed, "dt")), ["Row", "Table", "Footnote", "Footnote", "Date", "Statute", "Printed page"]);
  assert.deepEqual(texts(byTag(printed, "dd")).slice(2, 4), ["First note", "Second note"]);
  assert.equal(texts(byTag(printed, "dd"))[5], "Government Code 66000 et seq. (p.2)");

  // A box for each filter, with matching controls on filterable columns.
  const spec = (key) => calls.boxes.filter((b) => b.key === key).at(-1);
  const opts = async (key) => (await spec(key).options()).map((o) => [o.value, o.label, o.count]).sort((a, b) => a[0].localeCompare(b[0]));
  const countText = () => byClass(content, "count")[0].textContent;
  const rawBody = () => byClass(content, "sched-rate-rows")[0];
  assert.deepEqual([...new Set(calls.boxes.map((b) => b.key))].sort(),
    ["scagencies", "scbasis", "sccategory", "sccounty", "scentity", "scfy", "scpurpose", "scscope", "scstatus", "sctype"]);
  for (const key of ["scagencies", "scbasis", "scstatus"]) assert.ok(calls.cols.some((b) => b.key === key), key);
  assert.equal(spec("scagencies").many, true, "agencies are a long list to search");
  assert.equal(byId(content, "sched-filters").classes.includes("filters-more"), true);

  // Boxes offer only the values present, with counts, and "Basis not printed" for empty bases.
  assert.deepEqual(await opts("scbasis"), [
    [NO_BASIS, "Basis not printed", 1], ["per_acre", "Per acre", 1], ["per_dwelling_unit", "Per dwelling unit", 1],
    ["per_meter_size", "By meter size", 1], ["per_square_foot", "Per square foot", 1],
  ]);
  assert.deepEqual(await opts("sctype"), [["capacity_charge", "Capacity charge", 1], ["development_impact_fee", "Development impact fee", 3], ["school_facilities_fee", "School facilities fee", 1]]);
  assert.deepEqual(await opts("sccounty"), [[NONE, "(no county)", 1], ["Example", "Example", 4]]);
  assert.equal(countText(), "5 rows · 3 agencies");

  spec("scbasis").apply(NO_BASIS);
  assert.equal(countText(), "1 row · 1 agency");
  assert.equal(spec("scbasis").get(), NO_BASIS);
  assert.deepEqual(texts(rawBody().children.map((tr) => tr.children[1])), ["Traffic Fee"]);
  assert.deepEqual(texts(byClass(content, "filter-tag")), ["Basis: Basis not printed"]);
  // Each box counts against the other filters, never its own.
  assert.deepEqual(await opts("sctype"), [["development_impact_fee", "Development impact fee", 1]]);
  assert.equal((await opts("scbasis")).length, 5);
  spec("sctype").apply("capacity_charge");
  assert.equal(rawBody().textContent, "No rate matches these filters.");
  assert.equal(rawBody().children[0].children[0].getAttribute("colspan"), "11");
  // A tag removes its filter.
  byClass(content, "filter-tag").find((t) => t.textContent.startsWith("Fee type")).fire("click");
  assert.equal(countText(), "1 row · 1 agency");
  spec("scbasis").apply(`per_acre|${NO_BASIS}`);
  assert.equal(countText(), "2 rows · 1 agency");
  assert.deepEqual(texts(byClass(content, "filter-tag")), ["Basis: Per acre or Basis not printed"]);
  spec("scbasis").apply("");

  // The agency box filters the statewide table to several agencies.
  spec("scagencies").apply("City of Alpha|Beta Water District");
  assert.equal(countText(), "4 rows · 2 agencies");
  assert.deepEqual(await opts("scagencies"), [["<img src=x onerror=alert(1)>", "<img src=x onerror=alert(1)>", 1], ["Beta Water District", "Beta Water District", 1], ["City of Alpha", "City of Alpha", 3]]);
  assert.deepEqual(await opts("scstatus"), [["adopted", "Adopted", 4]]);
  spec("scagencies").apply("");

  // The download: every row under the filters, in the table's order.
  spec("sccounty").apply("Example");
  const x = await exportSchedules(ctx, { page: true });
  assert.equal(x.label, "Schedules");
  assert.equal(x.rows.length, 4);
  assert.deepEqual(x.filters, [{ label: "County", value: "Example" }]);
  assert.deepEqual(x.agency(ROWS[0]), ["City of Alpha", { type: "city", county: "Example" }]);
  assert.deepEqual(x.columns.map((c) => c.label).slice(0, 4), ["Agency", "County", "Program", "Fee type"]);
  const csv = csvText(x.csv, x.rows).replace(/^\uFEFF/, "").split("\r\n");
  assert.deepEqual(csv[0].split(",").slice(0, 3), ["schedule_row_id", "agency", "agency_as_printed"]);
  assert.ok(csv[0].endsWith(",fee_type_label,purpose_label,basis_label,rate_status_label,land_use_label,fee_category,fee_category_label,page_url"));
  assert.equal(csv.length, 6, "header, four rows and the closing line break");
  spec("sccounty").apply("");

  // Unscoped raw rates of unlike units are not given a numeric rank.
  const rateTh = byTag(content, "th").find((th) => th.textContent === "Rate");
  assert.equal(byTag(rateTh, "button").length, 0);
  assert.equal(byId(content, "sched-compare").tagName, "SELECT");

  // Search waits for typing to pause, then keeps the box focused.
  const q = byId(content, "sched-q");
  q.value = "storm";
  q.fire("input");
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(countText(), "1 row · 1 agency");
  assert.deepEqual(texts(byClass(content, "filter-tag")), ["“storm”"]);
  assert.equal(focused, byId(content, "sched-q"));
  assert.equal(focused.getAttribute("value"), "storm");

  // An agency link opens that agency's schedule.
  const link = byTag(content, "a").find((a) => a.textContent === "City of Alpha");
  assert.equal(link.getAttribute("href"), "?view=schedules&agency=City%20of%20Alpha");
  assert.equal(link.fire("click").defaultPrevented, true);
  assert.equal(byTag(content, "h2")[0].textContent, "City of Alpha");
  assert.equal(content.scrolled, 1);
}

// Column choices change presentation only. Keep old statewide preferences,
// individual agency layouts, publisher offsets and downloadable rows intact.
{
  const { SCHEDULE_DETAIL_COLUMNS } = await import("../lib/schedules.js");
  const saved = new Map([["mfa:schedule-rate-hidden:v1", "[2,9,10,100]"]]);
  const originalStorage = globalThis.localStorage;
  globalThis.localStorage = { getItem: k => saved.get(k) ?? null, setItem: (k,v) => saved.set(k,v) };
  try {
    const extras = { tier_or_band: "Zone A", exemptions_credits: "Credit against prior charge",
      methodology_formula: "Lots × amount", indexing_rule: "April index", nexus_study: "Park study",
      footnote_as_printed: "Low | High", end_date: "2031-06-30", adopting_instrument: "Resolution 2",
      unit_note_as_printed: "One unit per lot", local_authority: "Park ordinance",
      row_as_printed: "<img> Single Family Detached $1,200.50 per unit" };
    const sample = row(extras);
    const csv = csvOf([sample, ROWS[1]], [...SCHEDULE_COLUMNS, ...SCHEDULE_DETAIL_COLUMNS]);
    const source = { _pages: 6, publication_title: "Council packet / packet pages 30–35",
      source_id:sample.source_id,source_sha256:sample.source_sha256,official_source_url:sample.official_source_url };
    const { content, ctx, calls } = mount(fetchOk(csv), {
      sourceById: new Map([[sample.source_id, source]]),
      officialUrl: (url, page) => page ? url + "#page=" + page : url,
    });
    renderSchedules(content, ctx);
    await settle();
    const menu = () => byClass(content, "sched-rate-menu")[0];
    const table = () => byClass(content, "schedules-grid")[0];
    const head = () => byTag(table(), "th").map(th => (byClass(th, "col-label")[0] ?? th).textContent);
    const cell = label => byTag(table(), "td").find(td => td.getAttribute("data-heading") === label);
    const toggle = (key, checked = true) => {
      const input = byTag(menu(), "input").find(el => el.getAttribute("value") === key);
      input.checked = checked;
      input.fire("change");
    };
    assert.deepEqual(head(), ["Agency", "Program", "Applies to", "Rate", "Unit", "Basis", "Status", "Dates"]);
    for (const k of ["purpose","use","unitText","unitNote","tier","credits","formula","indexing","study",
      "footnotes","end","instrument","local","statute","authorityPage","row","publisherPage"]) toggle(k);
    assert.equal(cell("Purpose").textContent, "Parks");
    assert.equal(cell("Land use as printed").textContent, sample.land_use_as_printed);
    assert.equal(cell("Unit as printed").textContent, sample.unit_as_printed);
    assert.equal(cell("Tier or zone").textContent, extras.tier_or_band);
    assert.equal(cell("Exemptions and credits").textContent, extras.exemptions_credits);
    assert.equal(cell("Formula").textContent, extras.methodology_formula);
    assert.equal(cell("Indexing rule").textContent, extras.indexing_rule);
    assert.equal(cell("Nexus study").textContent, extras.nexus_study);
    assert.equal(cell("Footnotes").textContent, "Low\nHigh");
    assert.equal(cell("Effective end").textContent, extras.end_date);
    assert.equal(cell("Local authority").textContent, extras.local_authority);
    assert.equal(cell("Statutory authority").textContent, sample.statutory_authority);
    assert.equal(cell("Authority page").textContent, "2");
    assert.equal(cell("Row as printed").textContent, extras.row_as_printed);
    assert.equal(byTag(table(), "img").length, 0);
    const publisher = () => byTag(cell("Publisher page"), "a")[0];
    assert.equal(publisher().getAttribute("href"), sample.official_source_url + "#page=32");
    assert.equal(publisher().textContent, "p.32 ↗");
    toggle("evidence");
    byTag(cell("Evidence"), "button")[0].fire("click");
    assert.deepEqual(calls.opened, [[sample.source_id, 3]]);
    const before = head();
    ctx.rerender();
    assert.deepEqual(head(), before);
    source._pages = 5;
    ctx.rerender();
    assert.equal(publisher().getAttribute("href"), sample.official_source_url);
    assert.equal(publisher().textContent, "Page unverified ↗");
    const x = await exportSchedules(ctx);
    assert.equal(x.rows.length, 2);
    for (const k of SCHEDULE_DETAIL_COLUMNS) assert.ok(x.csv.some(col => col.key === k));
    assert.equal(x.csv.find(c => c.key === "indexing_rule").value(x.rows[0]), extras.indexing_rule);
    assert.equal(filterSchedules(x.rows, {q:"April index"}).length, 1);
    const reset = () => byTag(menu(), "button").find(b => b.textContent === "Reset columns").fire("click");
    reset();
    assert.equal(head().length, 11);
    ctx.selection = {agency: sample.agency};
    ctx.rerender();
    assert.equal(head().length, 7);
    toggle("tier");
    assert.equal(byClass(content, "schedules-grid").length, 2);
    for (const t of byClass(content, "schedules-grid")) {
      assert.equal(byTag(t, "th").length, 8);
      assert.equal(byTag(t, "td").length, 8);
    }
    assert.equal(cell("Tier or zone").textContent, "Zone A");
    assert.equal(byTag(byClass(content, "schedules-grid")[1], "td").at(-1).textContent, "—");
    ctx.selection = {};
    ctx.rerender();
    assert.equal(head().length, 11);
    ctx.selection = {agency: sample.agency};
    ctx.rerender();
    assert.equal(head().length, 8);
    reset();
    assert.equal(head().length, 7);
  } finally {
    if (originalStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = originalStorage;
  }
}

// The visible rates, prototype totals and downloads share the category
// selection, including when the reader opens a particular agency.
{
  const { content, ctx, calls } = mount(async (p) => {
    if (p === EXAMPLES_PATH) return CATEGORY_EXAMPLES_CSV;
    assert.equal(p, SCHEDULES_PATH);
    return csvOf(CATEGORY_ROWS.map(r=>({...r,review_status:"verified", effective_date:"2020-07-01",date_as_printed:"Effective July 1, 2020"})));
  });
  renderSchedules(content, ctx);
  await settle();

  const categoryBox = () => calls.boxes.filter((b) => b.key === "sccategory").at(-1);
  const printedRows = () => byTag(byClass(content, "schedules-grid")[0], "tbody")[0].children;
  const screenPrograms = () => printedRows().map((tr) => tr.children[1].textContent);
  const summary = () => {
    const panel = byClass(content, "sched-ex-nav")[0];
    if (!byClass(panel, "sched-ex-summary").length) { panel.open = true; panel.ontoggle(); }
    return byTag(byClass(panel, "sched-ex-summary")[0], "tbody")[0].children[0];
  };
  const displayedTotals = () => byTag(summary(), "td").slice(1).map((td) => td.textContent.match(/\$[\d,.]+/)?.[0]);
  const download = () => exportSchedules(ctx, { page: true });
  const screenAgreesWithDownload = async (expectedIds) => {
    const report = await download();
    assert.deepEqual(report.rows.map((r) => r.schedule_row_id), expectedIds);
    assert.deepEqual(screenPrograms(), report.rows.map((r) => r.fee_program));
    return report;
  };

  assert.deepEqual(displayedTotals(), ["$1,526", "$831", "$466"]);
  await screenAgreesWithDownload(["alpha-p3-001", "alpha-p3-002", "alpha-p4-001", "alpha-p3-003"]);
  const categorySort = byClass(content, "th-btn").find((button) => button.textContent === "Category");
  categorySort.fire("click");
  assert.deepEqual(screenPrograms(), ["Storm Drain Fee", "Traffic Fee", "Park Facilities Fee", "Fire Fee"]);
  assert.equal(byClass(content, "th-btn").find((button) => button.textContent === "Category")
    .parentNode.parentNode.getAttribute("aria-sort"), "ascending");

  categoryBox().apply("parks|safety|water");
  assert.deepEqual(displayedTotals(), ["$1,226", "$731", "$416"]);
  await screenAgreesWithDownload(["alpha-p3-002", "alpha-p3-001", "alpha-p3-003"]);

  categoryBox().apply("transport");
  assert.deepEqual(displayedTotals(), ["$300", "$100", "$50"]);
  const report = await screenAgreesWithDownload(["alpha-p4-001"]);
  assert.equal(report.rows[0].fee_category, "transport/");
  assert.ok(report.filters.some(({ label, value }) => label === "Category" && value === "Transportation"));

  byTag(summary(), "a")[0].fire("click");
  assert.deepEqual(texts(byClass(content, "sched-ex-amount")), ["$300.25", "$100.25", "$50.25"]);
  assert.ok(!content.textContent.includes("Park Facilities Fee"), "excluded fees do not appear on the agency schedule");
  assert.ok(!content.textContent.includes("Total with school fees"), "an excluded category cannot enter through the school estimate");
  assert.deepEqual((await download()).rows.map((r) => r.schedule_row_id), ["alpha-p4-001"]);
  assert.equal(categoryBox().get(), "transport");
}


// A native-source location is not a PDF page. Legacy PDF records still use
// their physical page, and the two models must not be mixed.
{
  const { SCHEDULE_EXPORT_COLUMNS, NATIVE_SCHEDULE_SOURCES_PATH, nativeScheduleSources, nativeScheduleBinding } = await import("../lib/schedules.js");
  const formats = [
    ["csv", "CSV record 470, column fee"],
    ["html", 'HTML table row "What is your new connection fee?", cell 2'],
    ["html", "HTML text p[7], chars 61-65"],
    ["html", "HTML text li[58], chars 14-22"],
    ["xlsx", 'worksheet "Fee Schedule" / cell D8'],
    ["docx", "word/document.xml / table[1] / tr[4] / tc[2]"],
  ];
  const native = formats.map(([source_format, source_native_locator], i) => row({
    schedule_row_id: "native-" + i, physical_pdf_page: "", printed_page: "",
    source_format, source_native_locator,
    official_source_url: "https://example.org/issuer/source." + source_format,
    source_id: "native-source-" + i,
  }));
  const csv = csvOf([ROWS[0], ...native], SCHEDULE_EXPORT_COLUMNS);
  assert.equal(parseSchedules(csv).rows.length, 7);
  for (const r of native) {
    assert.deepEqual(rowProblems(r), []);
    assert.deepEqual(evidenceFor(r, () => true), {sourceId:"", page:null, url:r.official_source_url, format:r.source_format, locator:r.source_native_locator});
    for (const changes of [{physical_pdf_page:"1"}, {printed_page:"1"}, {source_native_locator:"page 1"},
      {source_native_locator:""}, {source_id:""}, {official_source_url:""}, {source_format:"pdf"}, {source_format:"zip"}])
      assert.ok(rowProblems({...r, ...changes}).length, JSON.stringify(changes));
    assert.equal(filterSchedules(native, {q:r.source_native_locator}).length, 1);
  }
  const registry = {version:1,sources:native.map(r=>({
    source_id:r.source_id,agency:r.agency,source_sha256:r.source_sha256,
    source_format:r.source_format,official_source_url:r.official_source_url,source_bytes:100,
    records:[{schedule_row_id:r.schedule_row_id,source_native_locator:r.source_native_locator,raw_value:r.rate_as_printed},
      ...(r.source_format==="csv"?[{source_native_locator:"CSV record 471, column fee",raw_value:"More source evidence",note:"Corroboration"}]:[])]
  }))};
  const sources = nativeScheduleSources(registry);
  for (const r of native) {
    assert.ok(nativeScheduleBinding(r,sources));
    assert.ok(!nativeScheduleBinding({...r,official_source_url:"https://example.net/"},sources));
    assert.ok(!nativeScheduleBinding({...r,source_native_locator:"CSV record 999, column fee"},sources));
    assert.ok(!nativeScheduleBinding({...r,rate_as_printed:"99"},sources));
  }
  assert.equal(nativeScheduleSources({version:1,sources:[registry.sources[0],registry.sources[0]]}).size,0);
  // Long literal labels use the same grammar, strict binding and hard size cap.
  const makeLocator = length => {
    const shell = 'HTML table row "", cell 3';
    return 'HTML table row "' + "a".repeat(length-shell.length) + '", cell 3';
  };
  for (const length of [256,257,1024,1025]) {
    const locator = makeLocator(length);
    const long = {...native[1],schedule_row_id:"long-label-"+length,source_id:"long-src-"+length,source_native_locator:locator};
    const asset = {...registry.sources[1],source_id:long.source_id,records:[{schedule_row_id:long.schedule_row_id,source_native_locator:locator,raw_value:long.rate_as_printed}]};
    const maps = nativeScheduleSources({version:1,sources:[asset]});
    assert.equal(rowProblems(long).length===0,length<=1024);
    assert.equal(maps.size===1,length<=1024);
    assert.equal(nativeScheduleBinding(long,maps),length<=1024);
    if (length<=1024) {
      assert.ok(!nativeScheduleBinding({...long,rate_as_printed:"12345"},maps));
      assert.ok(!nativeScheduleBinding({...long,official_source_url:"https://example.net/other"},maps));
      assert.ok(!nativeScheduleBinding({...long,source_native_locator:makeLocator(length-1)},maps));
    }
  }
  for (const locator of ['HTML table row "invalid"quote", cell 3', 'HTML table row "invalid\nrow", cell 3','https://example.org/row', 'HTML table row "valid", cell 0']) {
    const bad = {...native[1],source_native_locator:locator};
    assert.ok(rowProblems(bad).length);
    const badAsset = {...registry.sources[1],records:[{schedule_row_id:bad.schedule_row_id,source_native_locator:locator,raw_value:bad.rate_as_printed}]};
    assert.equal(nativeScheduleSources({version:1,sources:[badAsset]}).size,0);
  }
  const {content,ctx,calls} = mount(fetchOk(csv),{
    verifiedSourceDirectory: async p=>p===NATIVE_SCHEDULE_SOURCES_PATH ? [registry] : null,
    selection:{agency:"City of Alpha"},
    sourceById:new Map(native.map(r=>[r.source_id,{}])),
    officialUrl:(raw,page)=>page ? raw + "#page=" + page : raw
  });
  renderSchedules(content,ctx);
  await settle();
  for (const r of native) {
    assert.ok(content.textContent.includes(r.source_native_locator));
    assert.ok(content.textContent.includes(r.source_sha256));
    assert.ok(content.textContent.includes(r.rate_as_printed));
    const links = byTag(content,"a").filter(x=>x.getAttribute("href")===r.official_source_url);
    assert.ok(links.length,"native official link without page anchor");
    assert.ok(links.some(x=>x.textContent.includes(r.source_format.toUpperCase())));
    assert.ok(links.some(x=>x.getAttribute("aria-label")==="Official publisher source (may change)"));
    assert.ok(links.every(x=>!x.getAttribute("href").includes("/releases/download/")));
  }
  assert.equal(calls.opened.length,0);
  assert.ok(content.textContent.includes("Supplementary native source evidence"));
  assert.ok(content.textContent.includes("archived native files are not offered for download"));
  assert.ok(content.textContent.includes("Capture SHA-256"));
  assert.ok(content.textContent.includes("More source evidence"));
  const report=await exportSchedules(ctx,{page:true});
  for (const r of native) {
    const x=report.rows.find(y=>y.schedule_row_id===r.schedule_row_id);
    assert.ok(x);
    assert.equal(report.csv.find(c=>c.key==="physical_pdf_page").value(x),"");
    for (const key of ["source_format","source_native_locator","official_source_url"])
      assert.equal(report.csv.find(c=>c.key===key).value(x),r[key]);
    assert.deepEqual(report.columns.find(c=>c.key==="official").value(x),
      {text:r.source_format.toUpperCase()+": "+r.source_native_locator,href:r.official_source_url});
  }
  const unavailable=mount(async p=>{
    if(p===NATIVE_SCHEDULE_SOURCES_PATH) throw Error("Do not load an unverified registry");
    return fetchOk(csv)(p);
  },{verifiedSourceDirectory:async p=>{if(p===NATIVE_SCHEDULE_SOURCES_PATH) throw Error("HTTP 429");return null;}});
  renderSchedules(unavailable.content,unavailable.ctx);
  await settle();
  assert.match(unavailable.content.textContent,/native rate rows? withheld/);
  const held=await exportSchedules(unavailable.ctx);
  assert.ok(held.rows.every(r=>!r.source_native_locator));
  assert.match(held.note,/manifest-verified native source binding/);
}

// One agency: grouped by purpose, then by program, with fund and authority columns.
{
  const { content, ctx } = mount(fetchOk(csvOf(ROWS)), { selection: { agency: "Beta Water District" } });
  renderSchedules(content, ctx);
  await settle();
  assert.equal(byTag(content, "h2")[0].textContent, "Beta Water District");
  assert.equal(byClass(content, "schedules-head")[0].children[2].textContent, `${entityTypeLabel("special_district")} · 1 document · 1 row`);
  assert.deepEqual(texts(byTag(content, "h3")), ["All Beta Water District fees", "Water"]);
  assert.equal(byTag(content, "h4")[0].textContent, "Capacity Charge Capacity charge");
  // The grid: the fee down the side, each land use across the top.
  const grid = byClass(content, "sched-grid")[0];
  assert.deepEqual(texts(byTag(byTag(grid, "thead")[0], "th")), ["Fee", "Other", "Evidence"]);
  assert.deepEqual(texts(byTag(grid, "tbody")[0].children.map((tr) => tr.children[0])), ["Water", "Capacity ChargeCapacity charge"]);
  const cell=byTag(grid, "tbody")[0].children[1].children[1];
  assert.match(cell.textContent, /^\$0 per meter/);
  assert.match(cell.textContent, /Applicability and conditions3\/4 inch meter/);
  // The printed cells, as before, behind the grid.
  const printed = byClass(content, "schedules-grid")[0];
  assert.deepEqual(texts(byTag(printed, "th")), ["Applies to", "Amount", "Per", "Dates", "Status", "Printed", "Evidence"]);
  const cells = texts(byTag(printed, "tbody")[0].children[0].children.slice(0, 4));
  assert.deepEqual(cells, ["3/4 inch meter", "$0", "per meter", "January 1, 2029"]);
}

{
  const { content, ctx } = mount(fetchOk(csvOf(ROWS)), { selection: { agency: "City of Alpha" } });
  renderSchedules(content, ctx);
  await settle();
  assert.equal(byClass(content, "schedules-head")[0].children[2].textContent,
    `${entityTypeLabel("city")} · Example County · 1 document · 3 rows`);
  assert.deepEqual(texts(byTag(content, "h3")), ["All City of Alpha fees", "Parks", "Transportation", "Drainage"]);
  assert.deepEqual(texts(byClass(content, "schedules-table-name")), ["Table 1 Fee Schedule", "Table 1 Fee Schedule", "Table 2"]);
  const traffic = byClass(content, "schedules-program")[1];
  assert.deepEqual(texts(byTag(traffic, "tbody")[0].children[0].children.slice(0, 3)), ["Other", "$300", "Basis not printed"]);
}

// Hesperia-type source note: printed amount preserved, historical collection
// cessation visible in the collapsed cell, never promoted to a numeric price.
{
  const conditions = "City ceased collection of A-04 Drainage fees in 2025 pursuant to court order. Exact day unresolved.";
  const r = row({fee_program:"A-04 Drainage DIF Fees",rate_status:"reported",rate:"",rate_as_printed:"$10,539.11",
    row_as_printed:"$10,539.11 per unit",applicability_conditions:conditions});
  const {content,ctx}=mount(fetchOk(csvOf([r])),{selection:{agency:r.agency}});
  renderSchedules(content,ctx);
  await settle();
  const grid=byClass(content,"sched-grid")[0];
  assert.match(grid.textContent,/Reported.*\$10,539\.11.*Printed only; no usable numeric rate.*Collection ceased; historical evidence only/s);
  assert.ok(grid.textContent.includes(conditions));
  assert.ok(byTag(grid,"summary").some(x=>x.textContent==="Collection ceased; historical evidence only."));
  const exported=await exportSchedules(ctx);
  assert.equal(exported.rows[0].rate,"");
  assert.equal(exported.rows[0].rate_as_printed,"$10,539.11");
}

// Two row URLs can name the same archive PDF; only a registry-bound URL
// gets an exact publisher page. Retain independently verified archive links
// and the alternate raw URL in data exports.
{
  const exact=row({schedule_row_id:"exact-rate"});
  const alternate={...exact,schedule_row_id:"alias-rate",official_source_url:"https://example.org/older.pdf#page=77"};
  const {content,ctx,calls}=mount(fetchOk(csvOf([exact,alternate])),{selection:{agency:exact.agency}});
  renderSchedules(content,ctx);
  await settle();
  const grid=byClass(content,"sched-grid")[0];
  const links=byClass(grid,"ext");
  assert.deepEqual(new Set(links.map(a=>a.getAttribute("href"))),new Set([exact.official_source_url+"#page=3","https://example.org/older.pdf"]));
  assert.ok(grid.textContent.includes("Page unverified"));
  const noPage=links.find(a=>a.getAttribute("href")==="https://example.org/older.pdf");
  assert.equal(noPage.getAttribute("aria-label"),"Official source; publisher page unverified");
  const btn=byTag(noPage.parentNode,"button")[0];
  btn.fire("click");
  assert.deepEqual(calls.opened,[[exact.source_id,3]]);
  const report=await exportSchedules(ctx);
  const official=report.columns.find(c=>c.key==="official");
  assert.deepEqual(official.value(alternate),{text:"document (publisher page unverified)",href:"https://example.org/older.pdf"});
  assert.deepEqual(official.value(exact),{text:"p.3",href:exact.official_source_url+"#page=3"});
  assert.equal(report.csv.find(c=>c.key==="official_source_url").value(alternate),alternate.official_source_url);
}

// A direct agency route must recover a roster outage without a navigation
// or refresh. Empty rosters cannot establish absence of current listings.
{
  let requests=0;
  const {content,ctx,calls}=mount(fetchOk(csvOf(ROWS)),{
    selection:{agency:"City of Alpha"},
    verifiedSourceDirectory:async()=>null,
    loadCoverage:async()=>{
      requests++;
      if(requests===1) throw Error("HTTP 503");
      if(requests===2) return {agencies:[]};
      return {agencies:[{name:"City of Alpha",county:"Example",type:"city",cls:"municipal"}]};
    }
  });
  renderSchedules(content,ctx);
  await settle();
  const retry=()=>byTag(content,"button").filter(b=>b.textContent.includes("jurisdiction roster")||b.textContent.includes("Jurisdiction roster still"));
  assert.equal(retry().length,1);
  assert.equal(retry()[0].textContent,"Retry jurisdiction roster");
  assert.equal(requests,1);
  await retry()[0].onclick();
  assert.equal(retry().length,1);
  assert.equal(retry()[0].textContent,"Jurisdiction roster still unavailable; retry");
  assert.equal(requests,2);
  await retry()[0].onclick();
  await settle();
  assert.equal(retry().length,0);
  assert.equal(requests,3);
  assert.equal(calls.rerender,2); // initial load and exactly one recovery
}

// The caller's selection (the address bar) decides each render; onSelect hears changes first.
{
  const sel = { agency: "City of Alpha" };
  const seen = [];
  const { content, ctx } = mount(fetchOk(csvOf(ROWS)), {
    selection: sel,
    onSelect: (s) => {
      seen.push(s);
      Object.assign(sel, s);
    },
  });
  renderSchedules(content, ctx);
  await settle();
  assert.equal(byTag(content, "h2")[0].textContent, "City of Alpha");
  byClass(content, "back")[0].fire("click");
  assert.equal(seen.length, 1);
  assert.deepEqual(Object.keys(seen[0]), SELECTION_KEYS);
  for (const k of ["agency", "agencies", "category", "county", "type", "basis", "purpose", "status"]) assert.ok(SELECTION_KEYS.includes(k), k);
  assert.deepEqual(Object.keys(SELECTION_PARTS).sort(), ["agencies", "basis", "category", "county", "entity", "fy", "pad", "pagency", "pbasis", "pcolumns", "pcomplete", "pcounty", "pfresh", "pissuer", "ppeer", "psd", "purpose", "scope", "status", "type"]);
  assert.equal(SELECTION_PARTS.type("capacity_charge"), true);
  assert.equal(SELECTION_PARTS.type("nonsense"), false);
  assert.equal(SELECTION_PARTS.basis(NO_BASIS), true);
  assert.equal(SELECTION_PARTS.category("water/stormwater"), true);
  assert.equal(SELECTION_PARTS.category("water/not-a-category"), false);
  assert.equal(seen[0].agency, "");
  assert.equal(byTag(content, "h2").length, 0);
  // A selection the page did not make (the back button) wins over the last one it did.
  sel.agency = "Beta Water District";
  content.replaceChildren();
  renderSchedules(content, ctx);
  assert.equal(byTag(content, "h2")[0].textContent, "Beta Water District");
  sel.agency = "";
  sel.page = "nonsense";
  sel.dir = "sideways";
  content.replaceChildren();
  renderSchedules(content, ctx);
  assert.equal(byClass(content, "count")[0].textContent, "5 rows · 3 agencies");
  // The address bar's "|" lists filter the table.
  sel.type = "capacity_charge|school_facilities_fee";
  content.replaceChildren();
  renderSchedules(content, ctx);
  assert.equal(byClass(content, "count")[0].textContent, "2 rows · 2 agencies");
  sel.type = "";
  // Unknown and roster-only deep links retain the jurisdiction header.
  sel.agency = "Nowhere";
  content.replaceChildren();
  renderSchedules(content, ctx);
  await settle();
  assert.equal(byTag(content, "h2")[0].textContent, "Nowhere");
  assert.ok(byClass(content, "muted").some((n) => n.textContent === "No matching jurisdiction or published schedule was found."));
}

// More rows than one page: a pager, and the page number stays inside the range.
{
  const many = Array.from({ length: 205 }, (_, i) => row({ schedule_row_id: `alpha-p3-${String(i).padStart(3, "0")}` }));
  const sel = { page: "9" };
  const { content, ctx } = mount(fetchOk(csvOf(many)), { selection: sel, onSelect: (s) => Object.assign(sel, s) });
  renderSchedules(content, ctx);
  await settle();
  assert.equal(byClass(content, "pager")[0].children[1].textContent, "page 2 of 2");
  assert.equal(byTag(content, "tbody")[0].children.length, 5);
  const [prev, , next] = byClass(content, "pager")[0].children;
  assert.equal(next.hasAttribute("disabled"), true);
  prev.fire("click");
  assert.equal(sel.page, 1);
  assert.equal(byTag(content, "tbody")[0].children.length, 200);
}

// ------------------------------------------------------------ real files, when present

const here = path.dirname(fileURLToPath(import.meta.url));
const dataRoot = process.env.MFA_DATA_ROOT || path.resolve(here, "..", "..", "mfa-data");
const realCsv = [process.env.MFA_SCHEDULES_CSV, path.join(dataRoot, SCHEDULES_PATH)].filter(Boolean).find((p) => existsSync(p));
if (realCsv) {
  const { rows, rejected } = parseSchedules(readFileSync(realCsv, "utf8"));
  assert.deepEqual(rejected, [], `${realCsv}: rows fail the contract`);
  assert.deepEqual(rows.filter((r) => !r.fee_category).map((r) => r.schedule_row_id), [], "every released row maps to a fee category");
  const built = buildSchedules(rows);
  for (const a of built.agencies) for (const g of a.purposes) assert.ok(PURPOSE_CATEGORY[g.purpose], g.purpose);
  const s = scheduleStats(rows);
  console.log(`  ${path.basename(realCsv)}: ${s.rows} rows, ${s.agencies} agencies, ${s.documents} documents, ${s.unpriced} cells without amount`);
}

const contractPath = process.env.MFA_SCHEDULES_CONTRACT;
if (contractPath && existsSync(contractPath)) {
  const contract = JSON.parse(readFileSync(contractPath, "utf8"));
  assert.deepEqual(contract.columns.map((c) => c.name), SCHEDULE_COLUMNS);
  const codes = (list) => list.map(([k]) => k);
  assert.deepEqual(Object.keys(contract.codes.normalized_fee_type), codes(FEE_TYPES));
  assert.deepEqual(Object.keys(contract.codes.purpose_category), codes(PURPOSES));
  assert.deepEqual(Object.keys(contract.codes.basis), codes(BASES));
  assert.deepEqual(Object.keys(contract.codes.rate_status), codes(RATE_STATUSES));
  assert.deepEqual(Object.keys(contract.codes.land_use_class), codes(LAND_USES));
  assert.deepEqual(Object.keys(contract.codes.review_status), codes(REVIEW_STATUSES));
  assert.deepEqual(contract.purpose_taxonomy_category, PURPOSE_CATEGORY);
  console.log(`  ${path.basename(contractPath)}: code lists match`);
}

{
  const {scheduleCoverage, programEvidenceCounts} = await import("../lib/schedules.js");
  const city = {name:"City of Alpha",county:"Example",type:"city",cls:"municipal"};
  const rate = row({review_status:"verified", effective_date:"2026-07-01", end_date:"2027-06-30", date_as_printed:"FY 2026-27"});
  const formula = row({...rate,schedule_row_id:"formula-a",fee_program:"Park dedication by appraisal",rate:"",rate_as_printed:"Per appraisal",row_as_printed:"Per appraisal",methodology_formula:"land appraisal divided by eligible lots"});
  const note = row({...formula,schedule_row_id:"not-applicable",fee_program:"Excluded fee",rate_as_printed:"N/A",row_as_printed:"N/A"});
  const regional = row({...rate,schedule_row_id:"regional",fee_program:"Regional transportation",applicability_conditions:"Regional program • Another Authority"});
  const proposal = row({...rate,schedule_row_id:"study",fee_program:"Policy proposal",rate_status:"proposed"});
  const historic = row({...rate,schedule_row_id:"historic",fee_program:"Earlier fee",effective_date:"2020-07-01",end_date:"2021-06-30",date_as_printed:"FY 2020-21"});
  const noFee = row({...formula,schedule_row_id:"no-fee",fee_program:"No fee printed",rate_as_printed:"No Fee",row_as_printed:"No Fee"});
  const a = scheduleCoverage([city],[rate,{...rate,schedule_row_id:"second-rate"},formula,note,regional,proposal,historic,noFee],"2026-12-22").records[0];
  assert.deepEqual(programEvidenceCounts(a),{labels:6,verified:6,withRates:2,current:1,withMethods:1});
  assert.equal(a.rates,3,"preserve existing rate-cell counts");
  assert.equal(a.dated,2,"two current cells, one current label");
  assert.deepEqual(programEvidenceCounts({}),{labels:0,verified:0,withRates:0,current:0,withMethods:0});
}


// Only complete, explicitly grouped rows with matching units are comparable.
{
  const { scheduleSubtotals } = await import("../lib/schedules.js");
  const rows = ["0.101", "0.205", "0.500"].map((rate, i) => ({
    rate, source_id: "demo", physical_pdf_page: i === 0 ? "1" : "2", schedule_row_id: String(i),
    basis: "per_square_foot", unit_as_printed: "SF", subtotal_label: "Test zone",
    subtotal_components: "3", subtotal_printed_usd: "0.807",
  }));
  const [check] = scheduleSubtotals(rows);
  assert.deepEqual(scheduleSubtotals(rows.map(r => ({...r, basis:"land_value_per_acre"}))), []);
  assert.deepEqual(scheduleSubtotals(rows.map(r => ({...r, basis:"acres_per_resident"}))), []);
  assert.deepEqual(scheduleSubtotals(rows.map(r => ({...r, basis:"multiplier_of_valuation"}))), []);
  assert.equal(check.calculated, "0.806");
  assert.equal(check.difference, "-0.001");
  assert.equal(check.result, "Consistent with rounding");
  assert.equal(check.row.physical_pdf_page, "2");
  assert.deepEqual(scheduleSubtotals(rows.slice(1)), []);
  assert.deepEqual(scheduleSubtotals([rows[0], rows[0], rows[1]]), []);
  for (const change of [{source_id:"another"}, {unit_as_printed:"acre"}, {rate:""}, {basis:"per_acre"}])
    assert.deepEqual(scheduleSubtotals([{ ...rows[0], ...change }, ...rows.slice(1)]), []);
  assert.equal(scheduleSubtotals(rows.map(r => ({...r, subtotal_printed_usd:"0.810"})))[0].result, "Review");
}

{
  const {scheduleCoverage, scheduleCoverageStatus} = await import("../lib/schedules.js");
  const city = {name:"Orange city", county:"Orange", cls:"municipal", type:"city"};
  const roster = [city, {...city, name:"Orange County", type:"county"},
    {...city, name:"Empty city"}];
  const rate = {agency:"City of Orange", county:"Orange", entity_type:"city",
    review_status:"verified", rate_status:"adopted", rate:"0", source_sha256:"a",
    effective_date:"2026-07-01", end_date:""};
  for (const basis of ["acres_per_1000_residents", "acres_per_dwelling_unit", "acres_per_resident", "square_feet_per_gross_acre"]) {
    const factor = {...rate, rate:"0.005", basis, end_date:"2027-06-30"};
    const one = scheduleCoverage([city], [factor], "2026-12-15").records[0];
    assert.equal(one.parklandFactors, 1);
    assert.equal(one.documents.size, 1);
    assert.equal(one.rates, 0);
    assert.equal(one.dated, 0);
    assert.equal(one.years.size, 0);
    const both = scheduleCoverage([city], [factor, {...rate, end_date:"2027-06-30"}], "2026-12-15").records[0];
    assert.equal(both.rates, 1);
    assert.equal(both.dated, 1);
  }
  // A dated proposal, a justified ceiling and a binding rate may use the
  // same fee name. Count only the binding or reported rate, even for $0.
  const covered = (...rows) => scheduleCoverage([city], rows, "2026-12-15").records[0];
  const proposal = {...rate, rate:"90", rate_status:"proposed", end_date:"2027-06-30"};
  const ceiling = {...proposal, rate:"100", rate_status:"maximum_justified"};
  const formula = {...rate, basis:"acres_per_1000_residents", rate:"2.5"};
  const labels = { fee_program:"Park", purpose_category:"parks", unit_as_printed:"lot" };
  const tallies = covered({ ...rate, ...labels }, { ...rate, ...labels, rate:"0" },
    { ...proposal, ...labels, fee_program:"Other" }, { ...ceiling, ...labels, unit_as_printed:"acre" },
    { ...formula, ...labels, purpose_category:"other" });
  assert.equal(tallies.rates, 2);
  assert.deepEqual([...tallies.ratePrograms], ["Park"]);
  assert.deepEqual([...tallies.ratePurposes], ["parks"]);
  assert.deepEqual([...tallies.rateUnits], ["lot"]);
  for (const r of [covered(proposal), covered(ceiling), covered(proposal, ceiling, formula)]) {
    assert.equal(scheduleCoverageStatus(r), "study");
    assert.equal(r.documents.size, 1);
    assert.equal(r.rates, 0);
    assert.equal(r.dated, 0);
    assert.equal(r.years.size, 0);
  }
  const mixed = covered(proposal, ceiling, formula, {...rate, end_date:"2027-06-30"});
  assert.deepEqual([mixed.proposals, mixed.studyLimits, mixed.parklandFactors, mixed.rates, mixed.dated], [1,1,1,1,1]);
  assert.equal(scheduleCoverageStatus(mixed), "current");
  const reported = covered(proposal, {...rate, rate_status:"reported"});
  assert.equal(reported.rates, 1);
  assert.equal(scheduleCoverageStatus(reported), "other");
  assert.equal(scheduleCoverageStatus(covered(formula)), "formula");
  assert.equal(scheduleCoverageStatus(covered({...formula, rate:"", basis:"", rate_status:"reported", rate_as_printed:"Based on cost of installation", methodology_formula:"Based on cost of installation"})), "formula");
  assert.equal(scheduleCoverageStatus(covered({...proposal, rate:""})), "absent");
  assert.equal(scheduleCoverageStatus(covered({...ceiling, review_status:"pending"})), "absent");
  assert.equal(scheduleCoverageStatus(covered({...proposal, applicability_conditions:"Regional program • Countywide"})), "absent");
  const amador = scheduleCoverage([
    {...city, county:"Amador", name:"Amador City city"},
    {...city, county:"Amador", name:"Amador County", type:"county"}
  ], [{...rate, county:"Amador", agency:"City of Amador City"}], "2026-12-15");
  assert.deepEqual(amador.records.map(r => r.rates), [1,0]);
  const archived = { ...rate, source_id:"city-schedule", source_sha256:"c".repeat(64),
    official_source_url:"https://example.org/schedule.pdf", effective_date:"2021-01-01" };
  const listing = { jurisdiction:archived.agency, source_id:archived.source_id, source_sha256:archived.source_sha256,
    official_source_url:archived.official_source_url, observed_date:"2026-12-10", heading:"Current schedule",
    url:"https://example.org/fees", capture_sha256:"f".repeat(64) };
  const withListing = (changes = {}, patch = {}, today = "2026-12-15") =>
    scheduleCoverage(roster, [{...archived, ...changes}], today, [{...listing, ...patch}]).records[0];
  assert.equal(withListing().dated,1);
  assert.equal(withListing().latest,"2021-01-01");
  assert.equal(withListing().years.get(2026),"p");
  assert.equal(withListing().years.has(2025),false);
  assert.equal(withListing({end_date:"2027-06-30"}).dated,1);
  assert.equal(withListing({}, {}, "2027-07-01").dated,0);
  const partialListing = {required_effective_date:"2021-01-01"};
  assert.equal(withListing({}, partialListing).dated,1);
  assert.equal(withListing({effective_date:""}, partialListing).dated,0);
  assert.equal(withListing({effective_date:"2022-01-01"}, partialListing).dated,0);
  assert.equal(withListing({effective_date:""}, {required_effective_date:""}).dated,0);
  const pageListing = {fee_program:"Capital facilities", required_page:13};
  const coveredRow = {fee_program:"Capital facilities", physical_pdf_page:"13"};
  assert.equal(withListing(coveredRow, pageListing).dated,1);
  assert.equal(withListing({...coveredRow, fee_program:"Sewer"}, pageListing).dated,0);
  assert.equal(withListing({...coveredRow, physical_pdf_page:"14"}, pageListing).dated,0);
  const listed = {schedule_row_ids:["covered"]};
  assert.equal(withListing({schedule_row_id:"covered"}, listed).dated,1);
  assert.equal(withListing({schedule_row_id:"other"}, listed).dated,0);
  assert.equal(withListing({}, listed).dated,0);
  assert.equal(withListing({schedule_row_id:"covered"}, {schedule_row_ids:"covered"}).dated,0);
  const calendarListing = {valid_through:"2026-12-31"};
  assert.equal(withListing({}, calendarListing, "2026-12-31").dated,1);
  assert.equal(withListing({}, calendarListing, "2027-01-01").dated,0);
  assert.equal(withListing({}, {valid_through:"2027-02-29"}).dated,0);
  assert.equal(withListing({end_date:"2027-06-30"}, calendarListing, "2027-01-01").dated,1);

  for (const patch of [{jurisdiction:"County of Orange"}, {source_sha256:"b".repeat(64)}, {source_id:"other"},
    {official_source_url:"https://example.org/different.pdf"}, {observed_date:"2026-12-16"}, {observed_date:"2026-09-31"},
    {capture_sha256:""}, {url:"javascript:void(0)"}]) assert.equal(withListing({},patch).dated,0);
  for (const row of [{rate_status:"reported"}, {rate_status:"proposed"}, {end_date:"2026-12-11"}, {rate:""},
    {date_as_printed:"FY 2023-24"}, {applicability_conditions:"District program • Fire district"}]) {
    assert.equal(withListing(row).dated,0);
  }
  const cases = [rate, {...rate, rate:""}, {...rate, rate_status:"proposed", end_date:"2027-06-30"},
    {...rate, effective_date:"2026-12-30"}, {...rate, end_date:"2026-09-30"},
    {...rate, agency:"County of Orange", entity_type:"county", end_date:"2027-06-30"},
    {...rate, county:"Other"}, {...rate, entity_type:"special_district"}];
  const {records,extra} = scheduleCoverage(roster,cases,"2026-12-15");
  assert.equal(records[0].rates,3);
  assert.equal(records[0].proposals,1);
  assert.equal(records[0].years.get(2026),"h");
  assert.equal(records[0].dated,0);
  assert.equal(records[0].documents.size,1);
  assert.equal(records[1].dated,1);
  assert.equal(records[2].rates,0);
  assert.equal(extra.length,2);
  const printed = {...rate, effective_date:"",date_as_printed:"FY 2026-27"};
  assert.equal(scheduleCoverage(roster,[printed],"2026-12-15").records[0].dated,1);
  assert.equal(scheduleCoverage(roster,[printed],"2027-07-01").records[0].dated,0);
  const dated = (row) => scheduleCoverage(roster, [{...rate, ...row}], "2026-12-15").records[0];
  for (const label of ["Calculations for Fiscal Year 2026-27 effective July 1, 2026 (1)", "FY 26/27", "FY 2026‐27", "2026 to 2027", "FY26-27", "Fiscal Year 2026- 2027", "FY 2027",
    "FY 2026-27 Fee (Effective July 1, 2026)", "Effective July 1, 2026 • FY2026/27"]) {
    assert.equal(dated({date_as_printed:label}).dated,1,label);
  }
  for (const label of ["26/27", "FY 26/28", "FY 2026-27 • FY 2025-26", "Next update FY 2027"]) {
    assert.equal(dated({date_as_printed:label}).dated,0,label);
  }
  const edition = {...rate, effective_date:"", date_as_printed:"Development Impact Fee Schedule (2026)"};
  const datedAt = (r, when) => scheduleCoverage(roster, [r], when).records[0];
  assert.equal(dated(edition).dated, 1);
  assert.equal(dated(edition).latest, "");
  assert.equal(datedAt(edition, "2026-02-01").dated, 1);
  assert.equal(datedAt(edition, "2027-01-01").dated, 0);
  assert.equal(datedAt(edition, "2025-12-31").dated, 0);
  assert.equal(dated({...edition,rate_status:"reported"}).dated, 0);
  assert.equal(dated({...edition,date_as_printed:"Fee Schedule 2026 (FSA-26-07) • FSA26-07(7-26)"}).dated, 1);
  for (const next of ["January 2027", "January 1, 2027"]) {
    const cycle = { ...edition, end_date:"2026-12-31", date_as_printed:"LAST UPDATED: January 2026 • Next Scheduled Update: " + next };
    assert.equal(datedAt(cycle, "2026-12-15").dated, 1);
    assert.equal(datedAt(cycle, "2027-01-01").dated, 0);
    assert.equal(dated({...cycle, end_date:""}).dated, 0);
    assert.equal(dated({...cycle, date_as_printed:cycle.date_as_printed.replace("2027", "2028")}).dated, 0);
    assert.equal(dated({...cycle, rate_status:"reported"}).dated, 0);
  }
  const impact = { ...edition, date_as_printed:"2026 IMPACT FEE SCHEDULE" };
  assert.equal(dated(impact).dated, 1);
  assert.equal(datedAt(impact, "2027-01-01").dated, 0);
  assert.equal(dated({...impact, date_as_printed:"2026 IMPACT FEE SCHEDULE draft"}).dated, 0);
  assert.equal(dated({...impact, rate_status:"proposed"}).dated, 0);
  const adjusted = {...impact, date_as_printed:"2026 Adjusted Development Impact Fees • July 1, 2026", effective_date:"2026-07-01"};
  assert.equal(datedAt(adjusted, "2026-06-30").dated, 0);
  assert.equal(datedAt(adjusted, "2026-07-01").dated, 1);
  assert.equal(datedAt(adjusted, "2027-01-01").dated, 0);
  assert.equal(dated({...adjusted, effective_date:""}).dated, 0);
  assert.equal(dated(adjusted).years.has(2025), false);
  const adjustment = {...rate, effective_date:"2026-01-01",date_as_printed:"EFFECTIVE JANUARY 1, 2026 • Annual CPI, November, LA • 3.6% • 1/1/2026"};
  assert.equal(dated(adjustment).dated, 1);
  assert.equal(datedAt(adjustment, "2027-01-01").dated, 0);
  assert.equal(dated({...adjustment,effective_date:"2026-02-01"}).dated, 0);
  const snapshot = {...edition,date_as_printed:"Current Master Fee Schedule • Print Date: 9/14/2026"};
  assert.equal(dated(snapshot).dated, 1);
  assert.equal(dated(snapshot).latest, "");
  assert.equal(datedAt(snapshot,"2026-09-13").dated, 0);
  assert.equal(datedAt(snapshot,"2027-07-01").dated, 0);
  for (const label of ["Print Date: 9/14/2026","Master Fee Schedule • Print Date: 9/14/2026",
    "Current Master Fee Schedule • Print Date: 9/31/2026","FY 2026 projection","Effective July 1, 2026"])
    assert.equal(dated({...edition,date_as_printed:label}).dated, 0);
  assert.equal(dated({date_as_printed:"July 1, 2026 • July 1st (Fiscal Year)"}).dated, 1);
  const carried = {...rate, effective_date:"2025-05-15", date_as_printed:"Effective May 15, 2025 • December 8, 2026 • water fees",
    applicability_conditions:"Current rate confirmed December 8, 2026. See https://example.org/report"};
  assert.equal(dated(carried).dated, 1);
  const iso = {...carried, date_as_printed:"Effective May 15, 2025 • 2026-12-08"};
  assert.equal(dated(iso).dated, 1);
  assert.equal(datedAt(iso, "2026-12-07").dated, 0);
  assert.equal(dated({...iso,date_as_printed:"Effective May 15, 2025 • 2026-12-09"}).dated, 0);
  assert.equal(dated(carried).latest, "2025-05-15");
  assert.equal(datedAt(carried, "2026-12-07").dated, 0);
  assert.equal(datedAt(carried, "2027-07-01").dated, 0);
  assert.equal(dated({...carried, applicability_conditions:""}).dated, 0);
  assert.equal(dated({...carried, date_as_printed:"Effective May 15, 2025"}).dated, 0);
  assert.equal(dated({...carried, applicability_conditions:"Current rate confirmed December 8, 2026. No link."}).dated, 0);
  const quarter = {...rate, effective_date:"", end_date:"2026-12-31",
    date_as_printed:"Above valid thru 12/31/2026 (updated 09/25/2026 CPI AUG2026)"};
  assert.equal(dated(quarter).dated,1);
  assert.equal(dated(quarter).latest,"");
  assert.equal(dated({...quarter, date_as_printed:"FEES VALID TO 12/31/2026 (Updated 09/25/2026; CPI: AUG2026)"}).dated,1);
  for (const d of ["2026-09-30","2027-01-01"]) assert.equal(scheduleCoverage(roster,[quarter],d).records[0].dated,0);
  for (const d of ["2026-10-01","2026-12-31"]) assert.equal(scheduleCoverage(roster,[quarter],d).records[0].dated,1);
  for (const changes of [{end_date:"2027-03-31"},{end_date:""},{rate_status:"proposed"},
    {date_as_printed:"Valid to 12/31/2026"},{date_as_printed:quarter.date_as_printed.replace("09/25","12/30")},
    {date_as_printed:quarter.date_as_printed.replace("09/25","09/31")},
    {applicability_conditions:"District program • CFD"},{applicability_conditions:"Other agency • Listed locally"}])
    assert.equal(dated({...quarter, ...changes}).dated,0);
  const prior = dated({...printed, effective_date:"2023-06-01"});
  assert.equal(prior.years.get(2022),"h");
  assert.equal(prior.years.has(2024),false);
  assert.equal(prior.years.get(2026),"p");
  assert.equal(dated({...printed, end_date:"2026-09-30"}).dated,0);
  assert.equal(dated({...printed, effective_date:"2026-10-01",end_date:"2026-10-31"}).dated,0);
  assert.equal(dated({...printed, applicability_conditions:"Regional program • Another district"}).rates,0);
  assert.equal(dated({...printed, rate_status:"reported"}).dated,0);
}

{
 const {scheduleComparisonKey, scheduleDisplayUnit, scheduleYearEvidence, filterSchedules, sortSchedules} = await import("../lib/schedules.js");
 const {sortExampleRows,sortRosterRows} = await import("../lib/schedules-view.js");
 const basis={basis:"per_square_foot", unit_as_printed:"per sq. ft.", rate_status:"adopted", effective_date:"2026-07-01", entity_type:"city"};
 const charged={...basis,rate:"10",agency:"B"}, zero={...basis,rate:"0",agency:"A"},
   blank={...basis,rate:"",agency:"C"}, percent={...basis,rate:"6",basis:"percent",agency:"Z"};
 const key=scheduleComparisonKey(charged);
 assert.equal(scheduleComparisonKey(blank),key);
 assert.notEqual(scheduleComparisonKey(percent),key);
 const discrepancy = {...charged, basis:"per_dwelling_unit", unit_as_printed:"per acre",
   applicability_conditions:"Conflicting sources • The adopted schedule specifies per unit."};
 assert.equal(scheduleComparisonKey(discrepancy),"");
 assert.equal(scheduleDisplayUnit(discrepancy),"Per dwelling unit (annual table prints “per acre”)");
 assert.equal(scheduleDisplayUnit({...discrepancy,basis:"per_other_unit",
   applicability_conditions:"Conflicting sources • The adopted schedule specifies per set."}),
   "Per set (annual table prints “per acre”)");
 assert.equal(scheduleDisplayUnit({...discrepancy,basis:"per_acre"}),"per acre");
 assert.equal(discrepancy.unit_as_printed,"per acre");
 const business = {...charged,basis:"per_other_unit",unit_as_printed:"per 1,000 sq.ft.",
   applicability_conditions:"Conflicting sources • The adopted schedule specifies per business. Footnote 1."};
 assert.equal(scheduleComparisonKey(business),"");
 assert.equal(scheduleDisplayUnit(business),"Per business (annual table prints “per 1,000 sq.ft.”)");
 assert.equal(scheduleDisplayUnit({...business,applicability_conditions:"Conflicting sources • Earlier amount."}),"per 1,000 sq.ft.");
 assert.equal(scheduleDisplayUnit({...business,applicability_conditions:"per business"}),"per 1,000 sq.ft.");
 assert.equal(scheduleDisplayUnit({...business,basis:"per_square_foot"}),"per 1,000 sq.ft.");
 assert.equal(scheduleDisplayUnit(charged),"per sq. ft.");
 const comparable=filterSchedules([charged,zero,blank,percent],{compare:key,entity:"municipal:city",fy:"2026-27"});
 assert.deepEqual(sortSchedules(comparable,{col:"rate",dir:"asc"}).map(r=>r.rate),["0","10",""]);
 assert.deepEqual(sortSchedules(comparable,{col:"rate",dir:"desc"}).map(r=>r.rate),["10","0",""]);
 assert.deepEqual(scheduleYearEvidence({...basis,date_as_printed:"FY 2023-24",effective_date:"2022-07-01"}),["2023-24"]);
 assert.deepEqual(filterSchedules([charged],{entity:"school"}),[]);
 const scenario=(n)=>new Map([["flat",{total:n}]]);
 assert.deepEqual(sortExampleRows([["Z",scenario(null)],["B",scenario(0)],["A",scenario(1)]],"flat","desc").map(r=>r[0]),["A","B","Z"]);
 assert.deepEqual(sortExampleRows([["Z",scenario(null)],["B",scenario(0)],["A",scenario(1)]],"flat","asc").map(r=>r[0]),["B","A","Z"]);
 assert.deepEqual(sortRosterRows([{name:"Z",rates:0},{name:"B",rates:5},{name:"A",rates:5}],"rates","desc").map(r=>r.name),["A","B","Z"]);
}

// District programs can be printed inside a municipal schedule. Match the
// named authority, never the municipality, even with a current publication.
{
  const {scheduleCoverage} = await import("../lib/schedules.js");
  const agency = "Valley Water District";
  const district = {name:agency, type:"special_district", cls:"special", county:"Example"};
  const city = {name:"Example city", type:"city", cls:"municipal", county:"Example"};
  const town = {name:"Example town", type:"town", cls:"municipal", county:"Example"};
  const base = {agency, county:"Example", entity_type:"special_district", rate:125, basis:"per_unit",
    review_status:"verified", rate_status:"adopted", effective_date:"2026-07-01", end_date:"2027-06-30",
    source_id:"example",source_sha256:"a".repeat(64), applicability_conditions:"District program • Valley Water District. Residential"};
  const count = (row,target=district) => scheduleCoverage([target],[row],"2026-12-22").records[0];
  assert.equal(count(base).rates,1);
  assert.equal(count(base).dated,1);
  for (const field of ["applicability_conditions", "fee_program"]) {
    for (const marker of ["District program","Regional program","Other agency"]) {
      const tagged = {...base,applicability_conditions:"",[field]:marker+" • "+agency+" • Connection fees"};
      assert.equal(count(tagged).rates,1);
      assert.equal(count({...tagged,[field]:tagged[field].replace(agency,agency+" East")}).rates,0);
      for (const host of [city,town]) {
        const hostRow = {...tagged,entity_type:host.type,agency:host.name};
        assert.equal(count(hostRow,host).rates,0);
        assert.equal(count(hostRow,host).documents.size,0);
      }
    }
  }
  assert.equal(count({...base,fee_program:"Other agency • Second district"}).rates,0);
  const eid={...district,name:"El Dorado Irrigation District"};
  const note={...base,agency:eid.name,applicability_conditions:"District program • EID. City and district amounts are separate."};
  assert.equal(count(note,eid).rates,0);
  assert.equal(count({...note,source_id:"placerville-93f9826fcd3f"},eid).rates,1);
  assert.equal(count({...note,source_id:"placerville-93f9826fcd3f",agency},district).rates,0);
  const namedTown={...base,agency:"Town of Example",entity_type:"town",applicability_conditions:""};
  assert.equal(count(namedTown,town).rates,1);
  const table=scheduleCoverage([city,district],[base,{...base,agency:"City of Example",entity_type:"city"}],"2026-12-22");
  assert.deepEqual(table.records.map(r=>[r.rates,r.dated]),[[0,0],[1,1]]);
}

// These secondary publications identify a district by its short name
// or a service county. They do not establish a charge for a host city.
{
  const {scheduleCoverage} = await import("../lib/schedules.js");
  for (const [agency, county, name, source_id, source_sha256] of [
    ["Hesperia Water District", "San Bernardino", "Hesperia County Water District",
      "hesperia-c440b65fb3c4", "c440b65fb3c4f992db80637ee958dbc433b5ce788ac12288ee137e8013957133"],
    ["Yucaipa Valley Water District", "Riverside", "Yucaipa Valley Water District",
      "calimesa-116463060452", "1164630604522f61bc5e533fbc554a5fe75583bdb0b339c67ea1eca1a81d501b"]
  ]) {
    const district = {name, county:"San Bernardino", type:"special_district", cls:"special"};
    const city = {name:agency, county, type:"city", cls:"municipal"};
    const row = Object.freeze({agency, county, entity_type:"special_district", rate:"87.50", basis:"per_unit",
      review_status:"verified", rate_status:"adopted", source_id, source_sha256, effective_date:"2020-07-01",
      end_date:"2021-06-30", applicability_conditions:"District program • " + agency + ". Residential"});
    const get = (edit = {}, authority = district) =>
      scheduleCoverage([authority, city], [{...row,...edit}], "2026-12-22");
    const ok = get();
    assert.deepEqual(ok.records.map(v => [v.rates, v.dated]), [[1,0],[0,0]]);
    assert.deepEqual([...ok.records[0].publishers],[agency]);
    assert.equal(ok.extra.length,0);
    for (const mismatch of [{county:"Orange"}, {source_id:"other"}, {source_sha256:"0".repeat(64)},
      {agency:agency + " Financing Authority"}, {entity_type:"city"}, {entity_type:"county_service_area"}])
      assert.equal(get(mismatch).records[0].rates,0);
    assert.equal(get({}, {...district, name:name+" Financing Authority", aliases:[name]}).records[0].rates,0);
    assert.equal(get({}, {...district, county:"Orange"}).records[0].rates,0);
    assert.equal(scheduleCoverage([district,{...district}], [row], "2026-12-22").records[0].rates,0);
  }
}
// Incorporated town and consolidated city/county aliases in the municipal
// roster must merge without changing the printed dataset or matching a
// similarly named district, another county, or an ambiguous city key.
{
  const {scheduleCoverage,scheduleEntityMatches} = await import("../lib/schedules.js");
  for (const [agency,county,rawType,name,canonicalType] of [
    ["Town of Los Gatos","Santa Clara","town","Los Gatos town","city"],
    ["Town of San Anselmo","Marin","town","San Anselmo town","city"],
    ["Town of Apple Valley","San Bernardino","town","Apple Valley town","city"],
    ["Town of Corte Madera","Marin","town","Corte Madera town","city"],
    ["City and County of San Francisco","San Francisco","city","City and County of San Francisco","city_and_county"],
  ]) {
    const canonical = {name,county,type:canonicalType,cls:"municipal",names:[agency]};
    const row = Object.freeze({agency,county,entity_type:rawType,rate:"100.00",basis:"per_unit",
      review_status:"verified",rate_status:"adopted",effective_date:"2026-07-01",end_date:"2027-06-30",
      source_id:"alias-proof",source_sha256:"a".repeat(64),fee_program:"Parks"});
    const legacy = Object.freeze({...row,entity_type:canonicalType,rate:"101.00"});
    const district = {name:agency,county,type:"special_district",cls:"special"};
    const districtRow = Object.freeze({...row,entity_type:"special_district",rate:"102.00"});
    const ans = scheduleCoverage([canonical,district],[row,legacy,districtRow],"2026-12-24");
    assert.equal(ans.extra.length,0);
    assert.deepEqual(ans.records.map(a=>[a.rates,a.dated]),[[2,2],[1,1]]);
    assert.deepEqual([...ans.records[0].sourceEntityTypes],[rawType]);
    assert.equal(ans.records[0].type,canonicalType);
    assert.equal(row.entity_type,rawType);
    assert.equal(districtRow.entity_type,"special_district");
    assert.equal(scheduleEntityMatches("municipal:"+rawType,rawType,"municipal"),true);
    const wrongCounty = scheduleCoverage([canonical],[{...row,county:"Orange"}],"2026-12-24");
    assert.equal(wrongCounty.records[0].rates,0);
    const wrongName = scheduleCoverage([canonical],[{...row,agency:agency+" Utility District"}],"2026-12-24");
    assert.equal(wrongName.records[0].rates,0);
    const wrongType = scheduleCoverage([canonical],[{...row,entity_type:"special_district"}],"2026-12-24");
    assert.equal(wrongType.records[0].rates,0);
    const ambiguous = scheduleCoverage([canonical,{...canonical}],[row],"2026-12-24");
    assert.deepEqual(ambiguous.records.map(a=>a.rates),[0,0]);
    assert.equal(ambiguous.extra.length,1);
    const alternate = scheduleCoverage([canonical,{name:agency,county,type:rawType,cls:"municipal"}],[row],"2026-12-24");
    assert.deepEqual(alternate.records.map(a=>a.rates),[0,1]); // exact raw key takes precedence
    if (name!==agency) {
      const withoutAlias = scheduleCoverage([{...canonical,names:[]}],[row],"2026-12-24");
      assert.equal(withoutAlias.records[0].rates,0);
      assert.equal(withoutAlias.extra.length,1);
    }
  }
}
// Confirmation directory outage must not silently downgrade currentness.
{
  const {loadScheduleConfirmations,scheduleCoverage,scheduleCoverageStatus} = await import("../lib/schedules.js");
  const now = "2026-12-24";
  const roster = [
    {name:"Example city",county:"Orange",type:"city",cls:"municipal"},
    {name:"Another city",county:"Orange",type:"city",cls:"municipal"},
    {name:"Empty city",county:"Orange",type:"city",cls:"municipal"},
  ];
  const archived = {agency:"City of Example",county:"Orange",entity_type:"city",review_status:"verified",
    rate_status:"adopted",rate:"10",basis:"per_unit",fee_program:"Parks",source_id:"archived",
    source_sha256:"a".repeat(64),official_source_url:"https://example.org/archived.pdf",
    effective_date:"2021-01-01",end_date:"",schedule_row_id:"archived-row"};
  const current = {...archived,agency:"City of Another",source_id:"current",source_sha256:"b".repeat(64),
    schedule_row_id:"current-row",effective_date:"2026-07-01",end_date:"2027-06-30"};
  const listing = {jurisdiction:archived.agency,source_id:archived.source_id,source_sha256:archived.source_sha256,
    official_source_url:archived.official_source_url,observed_date:"2026-12-10",heading:"Current schedule",
    url:"https://example.org/fees",capture_sha256:"f".repeat(64),schedule_row_ids:[archived.schedule_row_id]};
  const declared = await loadScheduleConfirmations(async p => {
    assert.equal(p,"data/fee-schedule-confirmations.json");
    return [[listing]];
  });
  const empty = await loadScheduleConfirmations(async()=>[[]]);
  assert.deepEqual(empty,[]);
  assert.deepEqual(await loadScheduleConfirmations(async()=>null),[]); // verified manifest omission
  const unavailable = await loadScheduleConfirmations(async()=>{throw Error("HTTP 429")});
  assert.equal(unavailable,null);
  for (const response of [{bad:"shape"},[[{}]],undefined])
    assert.equal(await loadScheduleConfirmations(async()=>response),null);
  for (const patch of [
    {observed_date:"2026-02-30"},{valid_through:"2026-02-30"},{valid_through:"2026-12-01"},
    {schedule_row_ids:"archived-row"},{schedule_row_ids:[]},{schedule_row_ids:["archived-row","archived-row"]},
    {required_page:"0"},{required_page:"1.5"},{required_effective_date:"2026-13-01"},
    {fee_program:42},{dated_listing:"false"},{url:"https:///"},{source_id:1}
  ]) assert.equal(await loadScheduleConfirmations(async()=>[[listing,{...listing,...patch}]]),null,JSON.stringify(patch));
  const records = confirmations => scheduleCoverage(roster,[archived,current],now,confirmations).records;
  assert.deepEqual(records(declared).map(scheduleCoverageStatus),["current","current","absent"]);
  assert.deepEqual(records(empty).map(scheduleCoverageStatus),["other","current","absent"]);
  const expired = {...listing,valid_through:"2026-12-23"};
  const stale=records([expired])[0];
  assert.equal(scheduleCoverageStatus(stale),"recheck");
  assert.equal(stale.dated,0);
  assert.equal(stale.recheckRates,1);
  assert.equal(stale.recheckListings.size,1);
  // A new exact observation proves current without changing printed dates.
  assert.equal(scheduleCoverageStatus(records([expired,listing])[0]),"current");
  assert.equal(records([expired,listing])[0].recheckRates,undefined);
  // Mismatched scope and expired underlying rate never earn recheck provenance.
  for(const edit of [{schedule_row_ids:["wrong"]},{fee_program:"Wrong"},{required_page:17},{required_effective_date:"2020-01-01"}]) {
    const r=records([{...expired,...edit}])[0];
    assert.equal(scheduleCoverageStatus(r),"other");
    assert.equal(r.recheckRates,undefined);
  }
  const ended=scheduleCoverage(roster,[{...archived,end_date:"2026-12-23"}],now,[expired]).records[0];
  assert.equal(scheduleCoverageStatus(ended),"other");
  assert.equal(ended.recheckRates,undefined);
  assert.deepEqual(records(unavailable).map(scheduleCoverageStatus),["currentness_unknown","current","absent"]);
  assert.deepEqual(records(unavailable).map(r=>r.rates),[1,1,0]); // printed rates preserved
  assert.deepEqual(records(unavailable).map(r=>r.dated),[0,1,0]); // positive dated lower bound preserved
  assert.ok(records(unavailable).every(r=>r.currentEvidenceUnavailable));
  assert.ok(records(empty).every(r=>!r.currentEvidenceUnavailable));
}

// Exact Hesperia A-04 identities remain printed historical records even if
// a later current-listing capture repeats their source. Citywide Drainage
// is not the A-04 overlay and must remain separately eligible.
{
  const {scheduleCoverage}=await import("../lib/schedules.js");
  const agency="City of Hesperia",county="San Bernardino";
  const roster=[{name:"Hesperia city",type:"city",county,cls:"municipal"}];
  const rate={agency,county,entity_type:"city",rate_status:"reported",rate:"10539.11",fee_program:"A-04 Drainage DIF Fees",
    review_status:"verified",source_id:"hesperia-c440b65fb3c4",source_sha256:"c440b65fb3c4f992db80637ee958dbc433b5ce788ac12288ee137e8013957133",
    physical_pdf_page:"18",schedule_row_id:"hesperia-c440b65f-p18-s046",official_source_url:"https://example.gov/fees.pdf",date_as_printed:"",effective_date:"",end_date:""};
  const ordinary={...rate,fee_program:"Drainage",schedule_row_id:"hesperia-c440b65f-p18-other"};
  const listing={jurisdiction:agency,source_id:rate.source_id,source_sha256:rate.source_sha256,official_source_url:rate.official_source_url,
    observed_date:"2026-12-20",heading:"Current listing",url:"https://example.gov/fees",capture_sha256:SHA_A,schedule_row_ids:[rate.schedule_row_id,ordinary.schedule_row_id]};
  const current=new Set();
  const result=scheduleCoverage(roster,[rate,ordinary],"2026-12-29",[listing],current);
  assert.equal(result.records[0].rates,2);
  assert.equal(result.records[0].dated,1);
  assert.deepEqual([...current],[ordinary.schedule_row_id]);
  assert.equal(rate.rate,"10539.11");
}

// Los Banos 2026 July-start Exhibit A: a 2026 edition is not a December
// expiry. Exact source binding only; no inferred rate carry to the next FY.
{
  const {scheduleCoverage}=await import("../lib/schedules.js");
  const roster=[{name:"Los Banos city",county:"Merced",type:"city",cls:"municipal"}];
  const row={agency:"City of Los Banos",county:"Merced",entity_type:"city",
    rate_status:"adopted",rate:"10",basis:"per_unit",fee_program:"Parks",review_status:"verified",
    source_id:"los-banos-75ad868bd785",
    source_sha256:"75ad868bd785a392992c902187d8785a2a0be69392e22eeb164659fb7156e320",
    official_source_url:"https://losbanos.org/wp-content/uploads/2026/07/Fee-Table-2026.pdf",
    physical_pdf_page:"1",schedule_row_id:"test-los-banos",effective_date:"2026-07-01",end_date:"",
    date_as_printed:"2026 Adjusted Development Impact Fees • July 1, 2026",
    adopting_instrument:"City Council Resolution No. 7082, approved April 15, 2026."};
  const check=(day,edit={})=>scheduleCoverage(roster,[{...row,...edit}],day).records[0].dated;
  assert.equal(check("2026-12-31"),1);
  assert.equal(check("2027-01-02"),1);
  assert.equal(check("2027-06-30"),1);
  assert.equal(check("2027-07-01"),0);
  for (const edit of [{source_id:"wrong"},{source_sha256:"a".repeat(64)},
    {physical_pdf_page:"2"},{adopting_instrument:"Wrong resolution"},{official_source_url:"https://example.gov/"}])
    assert.equal(check("2027-01-02",edit),0);
}

console.log("schedules tests passed");
