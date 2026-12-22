import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { STATS_ASSESSMENT_SOURCES, getStatsAssessmentRows, parseStatsAssessedRows, summarizeAssessedRows, assessedLandUseTag } from "../lib/fee-assessment-summary.js";
import { PAYMENT_PATH, parsePermitPayments } from "../lib/payments.js";

const root = process.env.MFA_DATA_ROOT;
const read = file => readFileSync(join(root, file), "utf8");
const withRelease = { skip: !root };

test("a missing permit extract is unavailable and retried", async () => {
  let calls = 0;
  const missing = async () => { calls++; throw Error("HTTP 404"); };
  for (let i = 1; i <= 2; i++) {
    const { rows, failed } = await getStatsAssessmentRows(missing);
    assert.deepEqual(rows, []);
    assert.deepEqual(failed, STATS_ASSESSMENT_SOURCES.map(s => s.agency));
    assert.equal(calls, i * failed.length);
  }
});

test("verified extracts count fee lines by issuing city and date basis", withRelease, async () => {
  const { rows, failed } = await getStatsAssessmentRows(read);
  assert.deepEqual(failed, []);
  for (const source of STATS_ASSESSMENT_SOURCES) {
    const own = rows.filter(r => r.entity === source.agency);
    for (const split of [true, false]) {
      const groups = summarizeAssessedRows(own, split);
      assert.deepEqual(groups.reduce(([n,c], r) => [n+r.n,c+r.sum], [0,0]), [source.lines,source.cents]);
      assert.ok(groups.every(r => r.date && r.mean === r.sum/r.n));
    }
    const doc = JSON.parse(read(source.path));
    const one = doc.rows[0];
    const changed = patch => JSON.stringify({ ...doc, rows:[{...one,...patch}] });
    for (const p of [{assessed_cents:-1},{land_use_label_as_printed:" "},{assessment_line_count:0},
      {date_basis:"payment_date"},{agency:"County of Ventura"}])
      assert.throws(() => parseStatsAssessedRows(changed(p),source),/Unverified/);
    assert.throws(() => parseStatsAssessedRows(JSON.stringify({...doc,rows:[one,{...one,land_use_subtag_key:"other"}]}),source));
  }
  const oak = rows.filter(r => r.entity === "City of Oakland");
  assert.equal(oak.length, 4);
  assert.ok(oak.every(r => r.partial && r.dateBasis === "date_assessed" && assessedLandUseTag(r) === "unknown/unspecified"));
  const [g] = summarizeAssessedRows(oak);
  assert.deepEqual([g.n,g.sum], [31,38759431]);
  const source = STATS_ASSESSMENT_SOURCES.find(s => s.agency === "City of Oakland");
  const broken = JSON.parse(read(source.path));
  broken.rows[0].land_use_rollup = "Residential";
  assert.throws(() => parseStatsAssessedRows(JSON.stringify(broken),source));
  broken.rows.shift();
  const partial = await getStatsAssessmentRows(file => file === source.path ? JSON.stringify(broken) : read(file));
  assert.deepEqual(partial.failed, ["City of Oakland"]);
  assert.equal(partial.rows.length, rows.length-oak.length);
});

test("Reedley payments have distinct source, period and amount controls", withRelease, () => {
  const rows = parsePermitPayments(read(PAYMENT_PATH));
  assert.equal(rows.length, 12);
  assert.deepEqual(rows.reduce(([n,c],r) => [n+r.count,c+r.cents],[0,0]), [260,498693659]);
  assert.deepEqual([...new Set(rows.filter(r => r.partial).map(r => r.fy))].sort(),["2022-23","2026-27"]);
  const doc = JSON.parse(read(PAYMENT_PATH));
  for (const p of [{paid_cents:0},{measure:"charged on permit"},{date_basis:"issue_date"},
    {land_use_rollup:"Unknown"},{partial_fiscal_year:false},{paid_cents:100}]) {
    const altered = [{ ...doc.rows[0], ...p }, ...doc.rows.slice(1)];
    assert.throws(() => parsePermitPayments(JSON.stringify({...doc, rows:altered})));
  }
  assert.throws(() => parsePermitPayments(JSON.stringify({...doc, rows:[...doc.rows,doc.rows[0]]})));
  assert.throws(() => parsePermitPayments(JSON.stringify({...doc, evidence_scope:{}})));
  assert.throws(() => parsePermitPayments(read(STATS_ASSESSMENT_SOURCES[0].path)));
});

test("program statements stay outside numeric collections", withRelease, () => {
  const statements = JSON.parse(read("data/reported-no-receipts.json"));
  const ids = new Set(JSON.parse(read("data/reported-fee-collections.json")).map(r => r.record_id));
  const refs = new Map(JSON.parse(read("sources/index.json")).map(s => [s.source_id,s]));
  for (const r of statements) {
    assert.equal(r.numeric_amount, null);
    assert.ok(!ids.has(r.record_id));
    const src = refs.get(r.source_id);
    assert.equal(src.receiving_entity, r.receiving_entity);
    assert.equal(src.source_sha256, r.source_sha256);
  }
  assert.ok(statements.some(r => r.disposition === "hold_period_scope_unresolved"));
});

test("Santa Clara draft distinguishes printed fees from two program statements", withRelease, () => {
  const agency = "City of Santa Clara";
  const source = "annual-e5eb05a083d234370e";
  const forYear = r => r.receiving_entity === agency && r.fiscal_year === "2025-26";
  const records = JSON.parse(read("data/reported-fee-collections.json")).filter(forYear);
  const notes = JSON.parse(read("data/reported-no-receipts.json")).filter(forYear);
  assert.equal(records.length, 7);
  assert.deepEqual(records.map(r => Number(r.physical_pdf_page)).sort((a,b) => a-b), [9,10,11,12,13,14,15]);
  assert.equal(records.reduce((n,r) => n+Number(r.value_usd), 0), 22550400);
  assert.ok(records.every(r => r.source_id === source && r.is_primary_in_figure_group === "true" &&
    r.measure === "total_fees_collected" && Number(r.value_usd) > 0 && r.source_limitations.includes("DRAFT")));
  assert.equal(notes.length, 2);
  assert.equal(new Set(notes.map(r => r.record_id)).size, 2);
  assert.equal(new Set(notes.map(r => r.page_extract_pdf)).size, 1);
  assert.equal(new Set(notes.map(r => r.outlined_figure_pdf)).size, 2);
  assert.ok(notes.every(r => r.source_id === source && r.physical_pdf_page === "8" &&
    r.scope_note.includes("DRAFT") && r.numeric_amount === null &&
    !records.some(f => f.fee_program === r.fee_program)));
  assert.deepEqual(Object.fromEntries(notes.map(r => [r.fee_program, [r.disposition,r.excerpt]])), {
    "Affordable Housing Fee (Fund 565)": ["explicit_no_collections", "the City did not collect any developer fees"],
    "Patrick Henry Drive Infrastructure Impact Fee": ["explicit_no_receipts", "no revenue and incurred no expenditures"]
  });
});
