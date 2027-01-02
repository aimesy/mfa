// node tests/model.test.mjs
// Unit checks for the CSV reader, the figure model and the outline geometry.
// When an mfa-data checkout is present (MFA_DATA_ROOT, or ../mfa-data beside
// this repository), it also checks the model against the real release.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseCsv, parseCsvObjects, toCsv } from "../lib/csv.js";
import { buildModel, filterFigures, sortFigures, summarize, entityMatrix, fyRanges, fmtFy, fmtUsd, fmtSum, NONE, searchTerms, scopeLabel, scopeKey, scopeSymbol, basisLabel, grossNetLabel, feeLabel, feeKey } from "../lib/model.js";
import { FEE_LINKS } from "../lib/fee-links.js";
import { classifyRow, categoryLabel, categoryParam, categoryMatches, categoryTree, lawLabel, NOT_CLASSIFIED } from "../lib/taxonomy.js";
import { readArithmetic } from "../lib/arith.js";
import { outlineToPdfRect, outlineAgrees, isOutlineRed } from "../lib/evidence.js";
import { readPageLines, figureColumn, namesFromPage } from "../lib/pagelines.js";

assert.equal(fmtFy('["2020-21", "2021-22"]'), "2020–21, 2021–22");
assert.equal(fmtFy('["2020-21"]'), "2020–21");
assert.equal(fmtFy('["2020-21", "partial"]'), '["2020-21", "partial"]');
assert.equal(fmtFy("[see note]"), "[see note]");
assert.equal(fmtFy("2021-22"), "2021–22");
assert.equal(fmtFy("['2021-22', '2022-23']"), "2021–22, 2022–23");
assert.equal(fmtFy("['2021-22', 'memo']"), "['2021-22', 'memo']");
assert.equal(fmtFy("['2021-22';'2022-23']"), "['2021-22';'2022-23']");

// CSV: quoted commas, doubled quotes, embedded CRLF, BOM
{
  const text = '﻿a,b,c\r\n1,"x, y","say ""hi"""\r\n2,"line1\r\nline2",\r\n';
  const rows = parseCsv(text);
  assert.deepEqual(rows, [["a", "b", "c"], ["1", "x, y", 'say "hi"'], ["2", "line1\r\nline2", ""]]);
  const { columns, rows: objs } = parseCsvObjects(text);
  assert.deepEqual(columns, ["a", "b", "c"]);
  assert.equal(objs[1].b, "line1\r\nline2");
  assert.deepEqual(parseCsv(toCsv(columns, objs)).slice(1), rows.slice(1));
  assert.throws(() => parseCsvObjects("a,b\n1\n"), /has 1 fields/);
}

// Model: one printed figure recorded at two grains is shown and summed once.
{
  const base = {
    receiving_entity: "City of Example", entity_type: "city", county: "Alpha", fee_program: "Parks",
    fee_category: "parks", measure_as_printed: "Fees Collected", physical_pdf_page: "3", source_id: "s1",
    source_pdf: "sources/s1.pdf", outline_rect_pdf_points: "[10, 20, 60, 30]", land_use_scope: "not_split_in_source",
    source_limitations: "One | Two", arithmetic_check: "", value_is_printed_zero: "false",
  };
  const rows = [
    { ...base, record_id: "r1", figure_group_id: "g1", is_primary_in_figure_group: "true", fiscal_year: "2022-23", value_usd: "100.50" },
    { ...base, record_id: "r1b", figure_group_id: "g1", is_primary_in_figure_group: "false", fiscal_year: "2022-23", value_usd: "100.50", measure: "mixed" },
    { ...base, record_id: "r2", figure_group_id: "g2", is_primary_in_figure_group: "true", fiscal_year: "2024-25", value_usd: "0", value_is_printed_zero: "true", arithmetic_check: "1 + 1 = 2" },
    { ...base, record_id: "r3", figure_group_id: "g3", is_primary_in_figure_group: "true", fiscal_year: "2024-25", value_usd: "25", county: "", fee_category: "", receiving_entity: "Other District", entity_type: "special_district" },
  ];
  const m = buildModel(rows, [{ source_id: "s1", source_bytes: "1000", physical_page_count: "9" }]);
  assert.equal(m.figures.length, 3);
  assert.equal(m.problems.length, 0);
  const g1 = m.figureById.get("g1");
  assert.equal(g1.rows.length, 2);
  assert.equal(g1.restatements.length, 1);
  assert.equal(summarize(m.figures).sum, 125.5);
  assert.equal(m.entityByName.get("City of Example").sum, 100.5);
  assert.equal(m.sourceById.get("s1")._figures, 3);
  assert.deepEqual(g1.primary._rects, [[10, 20, 60, 30]]);
  // Words outlined over two printed lines are recorded as one rectangle per line.
  const outline = (text) => buildModel([{ ...rows[0], outline_rect_pdf_points: text }], []).figures[0].primary._rects;
  assert.deepEqual(outline("[[302.8, 560.4, 544.64, 573.84], [76.96, 573.84, 122.48, 585.44]]"), [[302.8, 560.4, 544.64, 573.84], [76.96, 573.84, 122.48, 585.44]]);
  for (const bad of ["[]", "[[1, 2, 3]]", "[[1, 2, 3, 4], null]", "[1, 2, 3]", "not json"]) assert.equal(outline(bad), null, bad);

  assert.equal(filterFigures(m.figures, { county: NONE }).length, 1);
  // A blank fee_category is placed from the fee name, marked as inferred.
  assert.equal(filterFigures(m.figures, { cat: NONE }).length, 0);
  assert.equal(filterFigures(m.figures, { cat: "parks" }).length, 3);
  assert.equal(m.figureById.get("g3").catInferred, true);
  assert.equal(m.figureById.get("g1").catInferred, false);
  assert.equal(filterFigures(m.figures, { county: `Alpha|${NONE}` }).length, 3, "values joined with | match any");
  assert.equal(filterFigures(m.figures, { type: "city|county" }).length, 2);
  assert.equal(filterFigures(m.figures, { county: "Alpha" }).length, 2);
  assert.equal(filterFigures(m.figures, { arith: "yes" }).length, 1);
  assert.equal(filterFigures(m.figures, { fyFrom: "2023-24" }).length, 2);
  assert.equal(filterFigures(m.figures, { q: "two example" }).length, 2, "search reaches limitations and names");
  assert.equal(filterFigures(m.figures, { q: '"city of example" 2024' }).length, 1);
  assert.deepEqual(searchTerms('a "b c" d'), ["a", "b c", "d"]);
  assert.deepEqual(sortFigures(m.figures, { col: "value", dir: "desc" }).map((f) => f.id), ["g1", "g3", "g2"]);
  const byOptional=[{...m.figures[0],id:"a",primary:{...m.figures[0].primary,county:"Z"}},
    {...m.figures[0],id:"b",primary:{...m.figures[0].primary,county:"A"}},
    {...m.figures[0],id:"c",primary:{...m.figures[0].primary,county:""}}];
  assert.deepEqual(sortFigures(byOptional,{col:"county",dir:"asc"}).map(f=>f.id),["b","a","c"]);
  assert.deepEqual(sortFigures(byOptional,{col:"county",dir:"desc"}).map(f=>f.id),["a","b","c"]);
  assert.deepEqual(sortFigures(byOptional,{col:"figureId",dir:"desc"}).map(f=>f.id),["c","b","a"]);


  const mx = entityMatrix(m.entityByName.get("City of Example"));
  assert.deepEqual(mx.years, ["2022-23", "2024-25"]);
  assert.equal(mx.groups[0].fees[0].cells.get("2022-23").length, 1);
  assert.deepEqual(mx.totals.map((t) => t.sum), [100.5, 0]);
}

// Fees: one fee per fee program unless a link joins names; labels carry every fund number.
{
  assert.equal(feeLabel(["Road Development Fund (Fund 582)", "Road Development Fund (Fund 1582)"]), "Road Development Fund (Fund 582/1582)");
  assert.equal(feeLabel(["Storm Impact Fee (Fund 420)", "Storm Drain Impact Fee (Fund 420)", "Storm Drain Development Impact Fee (Fund 410)"]), "Storm Drain Development Impact Fee (Fund 420/410)");
  assert.equal(feeLabel(["Fire Impact Fund (1061)", "Fire Impact Fund (106)"]), "Fire Impact Fund (1061/106)");
  assert.equal(feeLabel(["Supplemental Water Supply (Fund 15)", "Supplemental Water Supply (Fund 015)"]), "Supplemental Water Supply (Fund 015)", "a leading zero is the same number");
  assert.equal(feeLabel(["Water Facility", "Water"]), "Water");
  assert.equal(feeLabel(["A Fee Fund 310-314", "A Fee Fund 310-314 [2022-23]", "A Fee Fund 310-314"], "A Fee Fund 310-314"), "A Fee Fund 310-314");
  const row = (id, program, fy, value) => ({
    record_id: id, figure_group_id: id, is_primary_in_figure_group: "true", receiving_entity: "City of Example", fee_program: program,
    fiscal_year: fy, value_usd: value, physical_pdf_page: "1", source_id: `s-${fy}`, outline_rect_pdf_points: "[1, 2, 3, 4]",
  });
  const rows = [row("a", "Water Facility", "2014-15", "10"), row("b", "Water", "2016-17", "20"), row("c", "Sewer", "2016-17", "5")];
  const m = buildModel(rows, [], [["City of Example", "Water Facility", "Water", "balance", "$1"]]);
  assert.equal(m.fees.length, 2);
  const water = m.feeByKey.get(feeKey("City of Example", "Water Facility"));
  assert.equal(water, m.feeByKey.get(feeKey("City of Example", "Water")), "either name finds the fee");
  assert.deepEqual(water.names, ["Water Facility", "Water"]);
  assert.equal(water.sum, 30);
  assert.equal(water.joins.length, 1);
  assert.equal(m.entityByName.get("City of Example").fees.size, 2);
  const bad = buildModel(rows, [], [["City of Example", "Water", "Sewer", "wording", ""], ["City of Example", "Gone", "Water", "wording", ""]]);
  assert.equal(bad.feeProblems.length, 2, "a link to a missing name, and two names in one year, are reported");
}

// Formatting
{
  assert.equal(fmtUsd(102184.6), "$102,184.60");
  assert.equal(fmtUsd(5000), "$5,000");
  assert.equal(fmtUsd(-531574), "($531,574)");
  assert.equal(fmtSum(1234.5), "$1,235");
  assert.equal(fyRanges(["2014-15", "2015-16", "2016-17", "2019-20"]), "2014–15 to 2016–17, 2019–20");
  assert.equal(fyRanges(["2002-03"]), "2002–03");
}

// Short labels: several release codes share one name, and prose stays as written.
{
  assert.equal(scopeLabel("residential_and_nonresidential_not_split"), "Mixed");
  assert.equal(scopeLabel("mixed_residential_and_nonresidential_stated_in_source"), "Mixed");
  assert.equal(scopeLabel("residential_only_printed_subtotal"), "Residential");
  assert.equal(scopeLabel("nonresidential_only_stated_in_source"), "Non-residential");
  assert.equal(scopeLabel("not_split_in_source"), "Not split");
  assert.equal(scopeLabel(""), "Not recorded");
  assert.equal(scopeKey(NONE), NONE);
  assert.equal(scopeSymbol("residential_and_nonresidential_not_split"), "\u{1F3D9}\uFE0E");
  assert.equal(scopeSymbol("residential_only_stated_in_source"), "\u{1F3E0}\uFE0E");
  assert.equal(scopeSymbol("nonresidential_only_stated_in_source"), "\u{1F3E2}\uFE0E");
  assert.equal(scopeSymbol(""), "");
  assert.equal(basisLabel("cash_basis_report_is_titled_cash_balances_and_activities"), "Cash");
  assert.equal(basisLabel("modified_accrual; Note1 physical27"), "Modified accrual");
  assert.equal(basisLabel("Governmental funds use modified accrual."), "Governmental funds use modified accrual.");
  assert.equal(grossNetLabel("gross_refunds_reported_separately_in_source"), "Gross");
}

// Arithmetic: a note becomes tables only where its printed amounts close.
{
  const a = readArithmetic("The row's printed roll-forward closes: beginning fund balance 72,547 + Revenue 186,348 + Expenditure (219,686), which the report prints as a negative, + Interest Income 1,333 = the printed ending fund balance 40,542.");
  assert.deepEqual(a.groups.map((g) => [g.terms.map((t) => [t.op, t.label, t.amount]), g.total.label, g.total.amount]), [[
    [["", "Beginning fund balance", "72,547"], ["+", "Revenue", "186,348"], ["+", "Expenditure", "(219,686)"], ["+", "Interest Income", "1,333"]],
    "Ending fund balance", "40,542",
  ]]);
  assert.deepEqual(a.notes, []);

  // A printed dash stays a dash and is not added in; "less (x)" is the bracketed cell added.
  const b = readArithmetic("The ledger's own printed lines account for each other: BEGINNING BALANCE 07/01/19 5,057.32 plus FEES COLLECTED 11,841.83 and INTEREST EARNED 471.42, less REFUNDS - and EXPENDITURES (1,000.00), gives the printed ENDING BALANCE 6/30/20 of 16,370.57. The table is headed 2019/20.");
  assert.deepEqual(b.groups[0].terms.map((t) => [t.op, t.label, t.amount]), [
    ["", "BEGINNING BALANCE 07/01/19", "5,057.32"], ["+", "FEES COLLECTED", "11,841.83"], ["+", "INTEREST EARNED", "471.42"],
    ["−", "REFUNDS", "–"], ["+", "EXPENDITURES", "(1,000.00)"],
  ]);
  assert.equal(b.groups[0].total.label, "ENDING BALANCE 6/30/20");
  assert.deepEqual(b.notes, []);
  assert.deepEqual(b.facts, [{ label: "Table heading", value: "2019/20" }]);

  // Balances that match another report, and stated context, become table rows.
  const m = readArithmetic("Fees 1,000 + Interest 50 = the printed Total 1,050. The reading is corroborated across separately published reports: this fee's printed beginning balance (2,534,356.16) is the ending balance printed for it in the FY2017-18 report. Every figure stands in the column headed FY14/15, under the page heading For Fiscal Year 2014/15, and the balances are dated June 30, 2014 and June 30, 2015.");
  assert.deepEqual(m.groups[1], { caption: "Across reports", terms: [{ op: "", label: "Beginning balance, this report", amount: "(2,534,356.16)", value: -2534356.16 }], total: { label: "Ending balance, FY2017-18 report", amount: "(2,534,356.16)", value: -2534356.16 } });
  assert.deepEqual(m.facts, [{ label: "Column heading", value: "FY14/15" }, { label: "Page heading", value: "For Fiscal Year 2014/15" }, { label: "Balances dated", value: "June 30, 2014 and June 30, 2015" }]);
  assert.deepEqual(m.notes, []);

  // "plus that year's net": the line is left unstated, not filled from another total.
  const n = readArithmetic("Fees 30,000 + Interest 35,879 = the printed Total Revenues 65,879; and the printed Fund Balance - Beginning of Year 1,000,000 plus that year's net is the printed Fund Balance - End of Year 1,040,000.");
  assert.deepEqual(n.groups[1].terms.map((t) => [t.op, t.label, t.amount]), [["", "Fund Balance - Beginning of Year", "1,000,000"], ["+", "Net change", ""]]);

  // "that total" refers back; lines the note names without amounts stay blank.
  const c = readArithmetic("The column headed FY 2019/20 accounts for itself: its revenue lines give the printed revenue total of 1,184; opening balance 18,552 (Fund Balance, Beginning of Year) plus that total, less the expenditure total and plus the financing total, gives the printed Fund Balance, End of Year of 19,736.");
  assert.deepEqual(c.groups[0].terms.map((t) => [t.op, t.label, t.amount]), [
    ["", "Fund Balance, Beginning of Year", "18,552"], ["+", "Revenue total", "1,184"], ["−", "Expenditure total", ""], ["+", "Financing total", ""],
  ]);
  assert.deepEqual(c.notes, []);

  // Bare numbers are never named by guessing: without the page, an equation
  // with an unnamed line stays the note's own sentence.
  const bare = "The table reconciles exactly: 10,760,449.18 + 3,171,016.75 + 665,354.12 - 1,432,160.06 = 13,164,659.99, the printed ending balance.";
  const e = readArithmetic(bare, { value: 3171016.75, label: "Amount of Reportable Fees Collected" });
  assert.deepEqual(e.groups, []);
  assert.deepEqual(e.notes, [bare]);
  // With the page, every line takes the name printed beside its amount.
  const named = ["Beginning Balance", "Fees Collected", "Interest Earned", "Expenditures", "Ending Balance"];
  const ep = readArithmetic(bare, { value: 3171016.75, label: "Amount of Reportable Fees Collected", pageNames: (vs) => (vs.length === 5 ? named : null) });
  assert.deepEqual(ep.groups[0].terms.map((t) => [t.op, t.label, t.amount]), [
    ["", "Beginning Balance", "10,760,449.18"], ["+", "Fees Collected", "3,171,016.75"], ["+", "Interest Earned", "665,354.12"], ["−", "Expenditures", "1,432,160.06"],
  ]);
  assert.equal(ep.groups[0].total.label, "Ending Balance");
  assert.deepEqual(ep.notes, []);

  // A sentence stating one amount stays in the note's words, never a fact row
  // named from a fragment ("Includes a"); its semicolon pieces stay together.
  const one = readArithmetic("The total includes a $5,598,215 General Fund loan repayment. The seven lines sum to $12,226,455; no dash is treated as an observed zero.");
  assert.deepEqual(one.facts, []);
  assert.deepEqual(one.notes, ["The total includes a $5,598,215 General Fund loan repayment.", "The seven lines sum to $12,226,455; no dash is treated as an observed zero."]);
  // "add to 6,554,214.08" is one amount, not "6" and "554,214.08".
  assert.deepEqual(readArithmetic("And the county's sixteen spheres add to 6,554,214.08, the total its own summary page prints for all of them.").facts.map((f) => f.value), ["6,554,214.08"]);

  // Lines the note names once, then gives per fund in numbers; captions name the fund.
  const f = readArithmetic("Every column reconciles: Fees + Interest equals the printed Total Revenues for each fund (for example ADMIN 19,356 + 4,546 = 23,902; SEWER 329,478 + 126,850 = 456,328).");
  assert.deepEqual(f.groups.map((g) => [g.caption, g.terms.map((t) => t.label), g.total.label, g.total.amount]), [
    ["ADMIN", ["Fees", "Interest"], "Total Revenues", "23,902"], ["SEWER", ["Fees", "Interest"], "Total Revenues", "456,328"],
  ]);

  // An equation that does not close as written is shown as its printed lines,
  // without operators; it is never shown as a sum.
  const d = readArithmetic("Beginning balance 100 + Fees 50 = the printed Ending balance 175.");
  assert.equal(d.groups.length, 1);
  assert.equal(d.groups[0].printed, true);
  assert.deepEqual(d.groups[0].terms.map((t) => [t.op, t.label, t.amount]), [["", "Beginning balance", "100"], ["", "Fees", "50"]]);
  assert.deepEqual(d.notes, []);
  assert.deepEqual(readArithmetic(""), { groups: [], facts: [], notes: [] });
}

// Page names: each amount takes the words before it on its own printed line.
{
  // pdf.js items on a page turned 90 degrees, as on Santa Clara's ledger.
  const item = (str, row, at, width) => ({ str, transform: [0, 7, -8, 0, row, at], width });
  const ledger = [
    item("FY 2021-22 Ending Fund Balance", 209, 113, 104), item("20,682,234", 209, 622, 32),
    item("Fees Collected", 223, 113, 43), item("36,637,032", 223, 622, 32),
    item("Interest Earned", 238, 113, 44), item("577,716", 238, 631, 23),
    item("Expenditures", 252, 113, 38), item("(12,226,455)", 252, 620, 37),
    item("FY 2022-23 Ending Fund Balance", 266, 113, 104), item("45,670,527", 266, 622, 32),
    // The same amount again in another table, under another name and column.
    item("Totals", 568, 113, 20), item("12,226,455", 568, 86, 33),
  ];
  const lines = readPageLines(ledger);
  const column = figureColumn(lines, 36637032, "Fees Collected");
  assert.ok(column);
  assert.deepEqual(namesFromPage(lines, column, [20682234, 36637032, 577716, 12226455, 45670527]),
    ["FY 2021-22 Ending Fund Balance", "Fees Collected", "Interest Earned", "Expenditures", "FY 2022-23 Ending Fund Balance"]);
  // An amount not printed in the figure's column is not named.
  assert.equal(namesFromPage(lines, column, [36637032, 999]), null);
  // The figure's own line must carry the name the release records for it.
  assert.equal(figureColumn(lines, 36637032, "Interest Earned"), null);

  // A name wrapped over two lines ("REVENUES OVER (UNDER)" / "EXPENDITURES") is not read.
  const flat = (str, row, at, width) => ({ str, transform: [10, 0, 0, 10, at, row], width });
  const wrapped = readPageLines([
    flat("Fees", 500, 40, 20), flat("58,443", 500, 300, 30),
    flat("REVENUES OVER (UNDER)", 470, 40, 120), flat("EXPENDITURES", 459, 52, 70), flat("48,480", 459, 300, 30),
  ]);
  assert.equal(namesFromPage(wrapped, figureColumn(wrapped, 58443, "Fees"), [58443, 48480]), null);

  // Funds as columns: one row name for every amount is not a line name.
  const across = readPageLines([flat("Mitigation Fees", 500, 40, 70), flat("76,571", 500, 200, 30), flat("940,293", 500, 260, 30), flat("1,016,864", 500, 320, 40)]);
  assert.equal(namesFromPage(across, figureColumn(across, 940293, "Mitigation Fees"), [76571, 940293, 1016864]), null);
}

// Geometry: MuPDF top-left coordinates relative to the CropBox -> PDF user space.
{
  assert.deepEqual(outlineToPdfRect([0, 0, 612, 792], [100, 200, 150, 210]), [100, 582, 150, 592]);
  // CropBox offset from the origin (as on the Belmont and Big Bear Lake pages).
  assert.deepEqual(outlineToPdfRect([-12, 12, 600, 804], [486, 532.5, 522.8, 549.9]).map((v) => Math.round(v * 10) / 10), [474, 254.1, 510.8, 271.5]);
}

// Outline check: which ink patterns count as the evidence outline around a box.
{
  assert.ok(outlineAgrees([1, 1, 1, 1]), "full rectangle");
  assert.ok(outlineAgrees([0.09, 0.17, 0, 0.21]), "corner ticks (Corona style)");
  assert.ok(outlineAgrees([0, 0.28, 0, 0.28]), "box taller than the recorded rectangle");
  assert.ok(!outlineAgrees([1, 0.07, 0, 0.07]), "a box one row off touches the outline along one edge only");
  assert.ok(!outlineAgrees([0, 0, 0, 0.26]), "stray red on one side");
  assert.ok(!outlineAgrees([0, 0, 0, 0]), "nothing there");
  assert.ok(isOutlineRed(217, 0, 0) && isOutlineRed(255, 153, 153), "outline red and hairline pink");
  assert.ok(!isOutlineRed(0, 0, 0) && !isOutlineRed(128, 128, 128) && !isOutlineRed(255, 220, 0), "not ink, grey or yellow");
}

// The real release, when a checkout is present.
const releaseRoot = path.resolve(process.env.MFA_DATA_ROOT || fileURLToPath(new URL("../../mfa-data", import.meta.url)));
const releaseCsv = path.join(releaseRoot, "data/reported-fee-collections.csv");
if (existsSync(releaseCsv)) {
  const fees = parseCsvObjects(readFileSync(releaseCsv, "utf8"));
  const sources = parseCsvObjects(readFileSync(path.join(releaseRoot, "sources/index.csv"), "utf8"));
  const m = buildModel(fees.rows, sources.rows);
  assert.deepEqual(m.problems, [], "every figure group has exactly one primary row");
  // Each IDIF account keeps its own annual figures. A dash in the
  // 2019–20 schedule does not supply a zero or a second fee series.
  const audit = m.figures.filter(f => f.entity === "City of Carson" && f.fy === "2022-23");
  assert.equal(audit.length, 1);
  assert.equal(audit[0].primary.source_sha256, "d3e65e67444fc34d9ab1d6eaa5ac960729c864920cf7eef2db0556585c19c79a");
  assert.equal(Number(audit[0].primary.value_usd), 2671516);
  const carson = m.fees.filter(f => f.entity === "City of Carson" && /\(494[0-6]\)$/.test(f.label));
  assert.equal(carson.length, 7);
  assert.equal(carson.flatMap(f => f.figures).length, 37);
  for (const fee of carson) {
    const code = fee.label.match(/494[0-6]/)[0];
    assert.equal(fee.years.size, ["4940", "4945"].includes(code) ? 6 : 5);
    assert.equal(fee.years.size, fee.figures.length);
    assert.ok(!fee.years.has("2022-23"));
    assert.ok(fee.names.every(v => !/494\d/.test(v) || v.includes(code)));
  }
  const groups = new Set(fees.rows.map((r) => r.figure_group_id));
  assert.equal(m.figures.length, groups.size);
  const primarySum = fees.rows.filter((r) => r.is_primary_in_figure_group === "true").reduce((s, r) => s + Number(r.value_usd), 0);
  assert.ok(Math.abs(summarize(m.figures).sum - primarySum) < 0.01, "model sum equals the sum of primary rows");
  assert.ok(m.figures.every((f) => f.primary._rects && f.page), "every figure has an outline and a page");
  const unknownSources = m.figures.filter((f) => !m.sourceById.has(f.sourceId));
  assert.equal(unknownSources.length, 0, "every figure's source is in sources/index.csv");
  assert.deepEqual(m.feeProblems, [], "every fee link names programs in the release and joins no two names printed in one year");
  const links = new Set(FEE_LINKS.map(([e, a, b]) => `${e}|${a}|${b}`));
  assert.equal(links.size, FEE_LINKS.length, "no link is listed twice");
  const road = m.feeByKey.get(feeKey("City of Woodland", "Road Development Fund (Fund 582)"));
  assert.equal(road.label, "Road Development Fund (Fund 582/1582)");
  assert.strictEqual(m.feeByKey.get(feeKey("City of Woodland", "FUND 1582 - ROAD DEVELOPMENT FUND")), road);
  assert.notStrictEqual(m.feeByKey.get(feeKey("City of Woodland", "FUND 1682 - ROADS SLIF FUND")), road);
  assert.equal(road.figures.length, road.years.size, "one road development amount per reported year");
  for (const [agency, old, title] of FEE_LINKS.filter(([a,,t]) => a === "City of Woodland" && t.startsWith("FUND "))) {
    assert.strictEqual(m.feeByKey.get(feeKey(agency, old)), m.feeByKey.get(feeKey(agency, title)));
    const [, number, label] = /^FUND (\d+) - (.+)$/.exec(title);
    assert.equal(old.toUpperCase(), label + " (FUND " + number + ")");
  }
  assert.ok(m.feeByKey.get(feeKey("City of Woodland", "Water Development Fund (Fund 584)")) !== m.feeByKey.get(feeKey("City of Woodland", "Water Development Fund (Fund 580)")), "Fund 584 is its own fee");
  assert.equal(m.fees.length, new Set(m.figures.map((f) => feeKey(f.entity, f.program))).size - FEE_LINKS.length, "each link joins two fees into one");
  console.log(`release: ${fees.rows.length} rows, ${m.figures.length} figures, ${m.entities.length} jurisdictions, ${m.fees.length} fees, ${m.sources.length} sources`);
}

console.log("model tests passed");

// Taxonomy: a tagged row wins; release category codes map to namespaces; law
// and area are never inferred.
{
  assert.equal(classifyRow({ fee_category: "wastewater" }).cat, "water/wastewater");
  assert.equal(classifyRow({ fee_category: "Storm Drain" }).cat, "water/stormwater");
  assert.equal(classifyRow({ fee_category: "transportation" }).cat, "transport/");
  assert.equal(classifyRow({ fee_category: "parking" }).cat, "transport/parking");
  assert.equal(classifyRow({ fee_category: "Parking In-Lieu Fees" }).cat, "transport/parking");
  assert.equal(classifyRow({ fee_program: "In-Lieu Parking Fund" }).cat, "transport/parking");
  assert.equal(classifyRow({ fee_program: "In-Lieu Park Fee" }).cat, "parks/land");
  assert.equal(classifyRow({ fee_program: "Parkland Dedication" }).cat, "parks/land");
  assert.equal(classifyRow({ fee_program: "Parking Conversion Fund along Vallco Parkway" }).cat, "transport/parking");
  assert.equal(classifyRow({ fee_program: "Moulton Parkway / Laguna Niguel" }).cat, "transport/");
  assert.equal(classifyRow({ fee_program: "Parkway Tree Fee" }).cat, "environment/trees");
  assert.equal(classifyRow({ fee_program: "Park Development" }).cat, "parks/");
  assert.equal(classifyRow({ fee_program: "Spark Development" }).cat, "");
  assert.deepEqual(classifyRow({ fee_category: "unknown", fee_program: "Library Facilities Development Fund" }), { cat: "civic/libraries", catInferred: true, law: "", area: "", areaName: "" });
  assert.equal(classifyRow({ fee_category: "", fee_program: "Downtown Impact Fee Fund" }).cat, "");
  for (const [fee_program, cat] of [["IDIF Program Administration", "admin/program"],
    ["Utilities & Sustainability Fee (4946)", "utilities/"], ["Beautification Fee (Fund 4943)", "civic/beautification"]]) {
    const inferred = classifyRow({ fee_category: "unknown", fee_program });
    assert.equal(inferred.cat, cat);
    assert.equal(inferred.catInferred, true);
    assert.equal(classifyRow({ fee_category: "parks", fee_program }).cat, "parks/");
  }
  const justice = classifyRow({ fee_category: "criminal_justice", fee_program: "Criminal Justice (183)" });
  assert.equal(justice.cat, "safety/justice");
  assert.equal(justice.catInferred, false);
  assert.equal(categoryLabel(justice.cat), "Public safety › Criminal justice");
  assert.equal(categoryParam("criminal_justice"), justice.cat);
  assert.ok(categoryMatches(new Set(["safety"]), justice.cat));
  assert.ok(!categoryMatches(new Set(["safety/police"]), justice.cat));
  assert.equal(classifyRow({ fee_category: "public_safety" }).cat, "safety/");
  assert.equal(classifyRow({ fee_category: "police" }).cat, "safety/police");
  const tagged = classifyRow({ fee_category: "parks", fee_namespace: "parks", fee_subcategory: "land", fee_law: "quimby", geographic_scope: "area", area_name: "North Natomas" });
  assert.deepEqual(tagged, { cat: "parks/land", catInferred: false, law: "quimby", area: "area", areaName: "North Natomas" });
  assert.equal(classifyRow({ fee_category: "water", fee_namespace: "nonsense" }).cat, "water/supply", "an unknown namespace falls back to the category code");
  assert.equal(categoryLabel("water/wastewater"), "Water › Wastewater and sewer");
  assert.equal(categoryLabel("transport/"), "Transportation");
  assert.equal(categoryLabel(""), NOT_CLASSIFIED);
  assert.equal(lawLabel(""), NOT_CLASSIFIED);
  assert.equal(categoryParam("parks_recreation_open_space"), "parks", "old cat= links keep working");
  assert.equal(categoryParam("water/stormwater"), "water/stormwater");
  assert.ok(categoryMatches(new Set(["water"]), "water/wastewater"));
  assert.ok(categoryMatches(new Set(["water/wastewater"]), "water/wastewater"));
  assert.ok(!categoryMatches(new Set(["water/stormwater"]), "water/wastewater"));
  assert.ok(categoryMatches(new Set(["__none"]), ""));
  const tree = categoryTree(new Map([["water/wastewater", 2], ["water/", 1], ["parks/", 4], ["", 3]]));
  assert.deepEqual(tree.map((n) => [n.value, n.count]), [["water", 3], ["parks", 4], ["__none", 3]]);
  assert.deepEqual(tree[0].children.map((c) => c.value), ["water/wastewater", "water/"]);
  assert.deepEqual(tree[1].children, [], "a namespace with no subcategories has no children");
}


const { statsPeriodKind, statsPeriodMatches, statsSeries } = await import("../lib/model.js");
const sampleFigure = (fy, value) => ({ fy, value, entity: "City", primary: { _primary: true } });
const sourcePeriods = ["2021-22", "2022", "2022-23", "2023", "2023-24", "2024-25", "2025-26", "2026-27"];
assert.equal(statsPeriodKind("2022"), "calendar");
assert.equal(statsPeriodKind("2022-23"), "fiscal");
assert.equal(statsPeriodKind("2022-24"), "other");
assert.equal(statsPeriodKind("1999-00"), "fiscal");
assert.equal(statsPeriodMatches("2021-22", "", false), false);
assert.equal(statsPeriodMatches("2021-22", "2021-22", false), true);
assert.equal(statsPeriodMatches("2021-22", "", true), true);
assert.equal(statsPeriodMatches("2023", "2023-24", true), false);
const sourceFigures = [sampleFigure("2022-23", 0), sampleFigure("2023", 240),
  sampleFigure("2023-24", null), sampleFigure("2025-26", 10)];
const periods = statsSeries(sourceFigures, sourcePeriods);
assert.deepEqual(periods.fiscal.map(r => [r.fy,r.figures,r.sum]), [
  ["2022-23",1,0], ["2023-24",1,null], ["2024-25",0,null], ["2025-26",1,10], ["2026-27",0,null],
]);
assert.deepEqual(periods.calendar.map(r => [r.fy,r.sum]), [["2023",240]]);
assert.deepEqual(statsSeries([], sourcePeriods, "2021-22").fiscal.map(r => r.fy), ["2021-22"]);
const missingYear = statsSeries(sourceFigures, ["2022-23", "2024-25"]);
assert.deepEqual(missingYear.fiscal.map(r => r.fy), ["2022-23", "2023-24", "2024-25"]);
const noSource = statsSeries([], ["2022-23", "2024-25"]).fiscal[1];
assert.equal(noSource.missingPeriod, true);
assert.equal(noSource.sum, null);
assert.deepEqual(statsSeries([], ["2022-23", "2024-25"], "2022-23|2024-25").fiscal.map(r => r.fy), ["2022-23", "2024-25"]);
console.log("Stats reporting-period checks passed.");

// Run schedule-specific regressions in the standard Pages release check.
await import("./schedules.test.mjs");
await import("./mtn-sunny-schedules.test.mjs");

await import("./san-diego-taxonomy.test.mjs");

await import("./listing-scope-fixture.test.mjs");
await import("./special-district-listing-scope.test.mjs");
await import("./patterson-current-hold.test.mjs");

// These are publication invariants, not optional manual QA. The Pages
// workflow already runs this entry point on every release. Actual release
// concordance checks also run here when MFA_DATA_ROOT is a full checkout.
await import("./coverage-review.test.mjs");
await import("./municipal-release-coverage.test.mjs");
await import("./districts.test.mjs");
await import("./viewer-evidence-switch.test.mjs");

await import("./source-figure-scope.test.mjs");

await import("./release-ref.test.mjs");
