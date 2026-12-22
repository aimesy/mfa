import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { buildModel, summarize } from "../lib/model.js";
import { sourceFigureOccurrences, publisherPage } from "../lib/source-figures.js";

const fixture = {
  receiving_entity: "City of Example", entity_type: "city", county: "Alpha",
  fee_program: "Parks", fee_category: "parks", fiscal_year: "2024-25",
  measure_as_printed: "Fees Charged", figure_group_id: "canonical-fee",
  source_value_text: "$100", value_usd: "100",
};
const record = (source_id, physical_pdf_page, attrs = {}) => ({
  ...fixture, source_id, source_pdf: source_id + ".pdf", physical_pdf_page,
  record_id: source_id + "-record", outlined_figure_pdf: source_id + "-outlined.pdf",
  outline_rect_pdf_points: "[[10,20,30,40]]", ...attrs,
});
const source = {
  source_id: "B", source_pdf: "B.pdf", publication_title: "Report B",
  official_source_url: "https://example.test/report-b.pdf",
  covers_fiscal_year: "2024-25", physical_page_count: "30",
};
const model = buildModel([
  record("A", "3", { is_primary_in_figure_group: "true" }),
  record("B", "17", { source_value_text: "100.00", outline_rect_pdf_points: "[[50,60,70,80]]" }),
  record("B", "24", { record_id: "B-second", outline_rect_pdf_points: "[[90,100,110,120]]" }),
  record("B", "31", { record_id: "B-outside" }),
], [source]);
const src = model.sourceById.get("B");
const doc = sourceFigureOccurrences(model.figures, src);
assert.equal(doc.page, 17);
assert.deepEqual(doc.occurrences.map((x) => x.page), [17, 24, null]);
assert.deepEqual(doc.onPage(3), []);
assert.equal(doc.onPage(17)[0].row.record_id, "B-record");
assert.equal(doc.resolvePage(8), 8);
assert.equal(doc.resolvePage(31), 17);
assert.equal(summarize(model.figures).count, 1);
assert.equal(summarize(model.figures).sum, 100);

// Run the actual app's drawer and outline function with a small simulated
// DOM/PDF viewer so the page controls and evidence selection are exercised.
const app = readFileSync(process.env.MFA_TEST_APP || new URL("../app.js", import.meta.url), "utf8");
const declared = (name, after) => app.slice(app.indexOf("function " + name + "("), app.indexOf(after, app.indexOf("function " + name + "(")));
let shown, nodes, clicked, written, checked;
const state = { doc: "B", view: "sources", pg: null };
const issuer = /const ELK_GROVE_ISSUER_URL = "([^"]+)";/.exec(app)?.[1];
assert.ok(issuer?.startsWith("https://elkgrove.gov/"));
const ctx = {
  ELK_GROVE_ISSUER_URL: issuer,
  model, state, sourceFigureOccurrences, publisherPage, URL, location: { href: "https://example.test/" },
  el: (tag, props, ...children) => ({ tag, props, children }),
  panelTop: (buttons) => ({ tag: "top", children: buttons }),
  copyButton: (label, handler) => ({ tag: "copy", props: { label, handler } }),
  urlFor: ({ pinRef } = {}) => "?doc=B" + (pinRef ? "&ref=pinned" : ""),
  $: () => ({ querySelector: (selector) => {
    assert.equal(selector, ".ev-files .issuer-page");
    return all(nodes).find(n => n.props?.class === "issuer-page")?.props;
  } }),
  publicationTypeLabel: () => "Report",
  fmtFy: (v) => v, fmtInt: String, fmtBytes: String, fmtUsd: String,
  entityFilterLink: () => "", fileLink: (href, label) => ({ tag: "assetlink", props: { href, label } }), ensureViewer: () => ({}),
  viewerRoot: null, section: (_title, ...children) => ({ tag: "section", children }),
  para: () => null, ensureManifest: async () => null,
  ensureFileMeta: async () => (path) => ({ sha256: path + "-hash", bytes: 50 }),
  checkOutline: (...args) => { checked = args; return true; },
  dataUrl: (path) => "/files/" + path,
  writeUrl: (push) => { written = push; },
  openFigure: (id, opts) => { clicked = { id, opts }; },
  viewer: { show: (opts) => { shown = opts; }, goToPage: (p) => { clicked = p; } },
};
const runDrawer = runInNewContext(
  declared("officialUrl", "\n// ============================================================ STATE") +
  declared("evidencePageChanged", "\nfunction ensureViewer(") +
  declared("verifyOutline", "\nfunction section(") +
  declared("renderDocPanel", "\n// ============================================================ DOWNLOADS") +
  "\nrenderDocPanel", ctx);
runDrawer({ replaceChildren: (...children) => { nodes = children; } }, src);
await new Promise((resolve) => setImmediate(resolve));
assert.equal(shown.url, "/files/B.pdf");
assert.equal(shown.page, 17);
assert.equal(shown.boxesForPage(3).length, 0);
const [box] = shown.boxesForPage(17);
assert.equal(box.id, "canonical-fee");
assert.deepEqual(box.rects, [[50, 60, 70, 80]]);
assert.match(box.label, /100\.00/);
assert.equal(await box.verify(), true);
assert.equal(checked[0], "/files/B-outlined.pdf");
const all = (items) => Array.from(items).flatMap((x) => Array.isArray(x) ? all(x) :
  x && typeof x === "object" ? [x, ...all(x.children || [])] : []);
const pageBtn = all(nodes).find((n) => n.props?.class === "pdf-btn" && n.props.text === "p.24");
const currentLink = () => all(nodes).find(n => n.props?.class === "issuer-page").props.href;
assert.equal(currentLink(), source.official_source_url + "#page=17");
pageBtn.props.onclick();
assert.equal(currentLink(), source.official_source_url + "#page=24");
assert.equal(clicked, 24);
assert.equal(state.pg, 24);
assert.equal(written, false);
const link = new URL(all(nodes).find((n) => n.tag === "copy").props.handler());
assert.equal(link.searchParams.get("pg"), "24");
assert.equal(link.searchParams.get("ref"), "pinned");
const canonicalBtn = all(nodes).find((n) => n.props?.title?.startsWith("Open the canonical"));
canonicalBtn.props.onclick();
assert.equal(clicked.id, "canonical-fee");
assert.equal(clicked.opts.list.length, 1);
console.log("matched document page, live drawer callback, independent outline, pinned copy link, and canonical dedupe passed");

assert.equal(all(nodes).find((n) => n.tag === "assetlink")?.props.label, "Original report");
assert.equal(all(nodes).some((n) => n.tag === "small"),false);
runDrawer({ replaceChildren: (...children) => { nodes = children; } }, { ...src, source_pdf: issuer });
await new Promise((resolve) => setImmediate(resolve));
assert.equal(all(nodes).find((n) => n.tag === "assetlink")?.props.label, "Verified issuer PDF");
assert.match(all(nodes).find((n) => n.tag === "small")?.props.text, /Official Elk Grove copy/);

const packet = (pages, count) => ({ publication_title: "Agenda / packet pages " + pages, _pages: count });
assert.equal(publisherPage(src, 17), 17);
assert.equal(publisherPage(packet("238–249", 12), 5), 242);
assert.equal(publisherPage(packet("238-249", 12), 12), 249);
assert.equal(publisherPage(packet("41", 1), "1"), 41);
assert.equal(publisherPage(packet("297, 298, 300", 3), 3), 300);
assert.equal(publisherPage(packet("297, 298, 300", 2), 1), null);
assert.equal(publisherPage(packet("238–249", 11), 5), null);
assert.equal(publisherPage(packet("238–249", 12), 13), null);
assert.equal(publisherPage(packet("3, 3", 2), 2), null);
assert.equal(publisherPage(packet("0–2", 3), 1), null);
assert.equal(publisherPage(packet("40–42", 3), null), null);
assert.equal(publisherPage(packet("40–42#page=1", 3), 2), null);
assert.equal(publisherPage({publication_title:"Report / packet page 54", _pages:1}, 1), 54);

// The issuer link follows the occurrence in B rather than the primary in A.
// Changing publisher numbering must never reuse a stale page or overwrite
// an existing publisher fragment.
const otherFile = { ...model.figures[0].rows[1], source_pdf: "different.pdf" };
const mismatched = sourceFigureOccurrences([{ ...model.figures[0], rows: [otherFile] }], src);
assert.equal(mismatched.occurrences[0].page, null);
assert.deepEqual(mismatched.onPage(17), []);
for (const [pages, fragment, expected] of [
  ["101–130", "", "#page=124"],
  ["101–129", "", ""],
  ["101–130", "#publisher", "#publisher"],
]) {
  const report = { ...src, ...packet(pages, 30), official_source_url: source.official_source_url + fragment };
  state.pg = null;
  model.sourceById.set("B", report);
  runDrawer({ replaceChildren: (...children) => { nodes = children; } }, report);
  await new Promise(resolve => setImmediate(resolve));
  all(nodes).find(n => n.props?.class === "pdf-btn" && n.props.text === "p.24").props.onclick();
  assert.equal(currentLink(), source.official_source_url + expected);
  assert.equal(state.pg, 24);
  assert.equal(shown.boxesForPage(24)[0].id, "canonical-fee");
}

for (const title of ["Annual Report / print copy of the county web report",
    "Park Fees (MFA extract of official webpage; original HTML SHA-256 abc)"]) {
  const web = { ...src, publication_title: title, official_source_url: "https://example.test/web" };
  assert.equal(publisherPage(web, 17), null);
  state.pg = null;
  model.sourceById.set("B", web);
  runDrawer({ replaceChildren: (...children) => { nodes = children; } }, web);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(currentLink(), web.official_source_url);
  all(nodes).find(n => n.props?.class === "pdf-btn" && n.props.text === "p.24").props.onclick();
  assert.equal(currentLink(), web.official_source_url);
  assert.equal(state.pg, 24);
}

for (const title of [
  "Impact fees (MFA print extract)",
  "Impact fees • MFA print extract of county HTML. Original HTML SHA-256 abc",
  "Rates (MFA text print of official web page, 2026-12-14)",
  "Rate sheet (MFA transcription of selected Excel cells)",
  "Traffic report / DOCX rendering / FY 2024-25",
  "Annual report / XLSX rendering",
  "City revenue / CSV rendering",
]) assert.equal(publisherPage({ publication_title: title }, 2), null, title);
for (const path of ["fees.html?ref=2026", "rates.csv", "report.DOCX#section", "fees.xlsx"]) {
  assert.equal(publisherPage({ official_source_url: "https://example.test/" + path }, 2), null, path);
}
assert.equal(publisherPage({ publication_title: "Audit of the city website", official_source_url: "https://example.test/report.pdf?ref=fees.html" }, 2), 2);
assert.equal(publisherPage({ publication_title: "Office building fee report", official_source_url: "https://example.test/DocumentCenter/View/2025" }, 2), 2);

const originals = (title, count) => ({ publication_title: title, physical_page_count: String(count) });
const fresno = originals("City of Fresno Impact Fee Annual Report / packet page 27 / FY 2014-15", 1);
const sunnyvale = originals("City of Sunnyvale Development Fee Report FY 2018-19 / pages 1, 5, 15, 18, 19", 5);
assert.equal(publisherPage(fresno, 1), 27);
assert.equal(publisherPage(fresno, 2), null);
assert.deepEqual([1, 2, 3, 4, 5].map(n => publisherPage(sunnyvale, n)), [1, 5, 15, 18, 19]);
assert.equal(publisherPage(originals("Budget / pages 9", 1), 1), 9);
assert.equal(publisherPage(originals("Report / packet page 27 / FY 2014", 1), 1), null);
assert.equal(publisherPage(originals("Report / pages 1, 1", 2), 1), null);
assert.equal(publisherPage(originals("Report / pages 1, 7", 3), 1), null);
assert.equal(publisherPage({ ...sunnyvale, official_source_url: "https://example.test/unpaginated.doc" }, 2), null);

// Imperial County's nine-page extract starts with a cover, a fund definition
// and seven budget pages. The issuer link uses the county's original page.
// The drawer and its pinned link retain the local page.
const imperialPages = [1, 301, 317, 318, 319, 320, 321, 322, 323];
const imperial = {
  ...src, ...originals("Imperial County / FY 2026–27 Adopted Budget, Volume 2, governmental funds budget detail / packet pages 1, 301, 317, 318, 319, 320, 321, 322, 323", 9),
  _pages: 9,
};
model.sourceById.set("B", imperial);
for (const [i, publisher] of imperialPages.entries()) {
  state.pg = i + 1;
  runDrawer({ replaceChildren: (...children) => { nodes = children; } }, imperial);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(shown.page, i + 1);
  assert.equal(currentLink(), source.official_source_url + "#page=" + publisher);
  const copied = new URL(all(nodes).find(n => n.tag === "copy").props.handler());
  assert.equal(copied.searchParams.get("pg"), String(i + 1));
}
assert.equal(publisherPage(imperial, 10), null);
assert.equal(publisherPage({ ...imperial, _pages: 8 }, 2), null);

// A supporting total keeps its old citation, including an exact receiver
// when several jurisdictions share one source. Never count it as a receipt.
{
  const {supportingEvidence} = await import("../lib/source-figures.js");
  const name = "Example County";
  const total = {record_id:"old", figure_group_id:"old-group", included_in_totals:false, receiving_entity:name,
    source_id:"older", source_sha256:"b".repeat(64), source_pdf:"old.pdf", physical_pdf_page:"3",
    official_source_url:"https://example.org/old.pdf", value_usd:"42.45", outlined_figure_pdf:"mark.pdf",
    outlined_figure_sha256:"f".repeat(64)};
  const reference = {...total, physical_page_count:"4"};
  const rows = [reference, {...reference, receiving_entity:"Sewer District"}];
  const example = buildModel([], rows, []);
  const info = (...values) => ({[name]:{detail:"Covers additional accounts.",rows:values}});
  const pick = (id, ...values) => supportingEvidence(example, info(...values), id);
  assert.equal(pick("old",total).doc.receiving_entity,name);
  assert.equal(pick("old-group",total).page,3);
  assert.equal(pick("old-group",total,{...total,record_id:"second"}),null);
  assert.equal(pick("missing",total),null);
  for (const edit of [{source_id:"other"}, {source_pdf:"other.pdf"}, {source_sha256:"1".repeat(64)},
    {physical_pdf_page:"5"}, {physical_pdf_page:"0"}, {official_source_url:"https://other.example"},
    {receiving_entity:"unknown"}, {value_usd:""}, {included_in_totals:true}, {outlined_figure_sha256:"x"}])
    assert.equal(pick("old",{...total,...edit}),null);
  assert.equal(example.figures.length,0);
  assert.equal(example.figureById.size,0);
  example.figureById.set("old", {id:"old"});
  assert.equal(pick("old",total),null);
}

{
  const {supportingEvidence} = await import("../lib/source-figures.js");
  const tracy = {record_id:"county", included_in_totals:false, source_jurisdiction:"City of Tracy",
    receiving_entity:"San Joaquin County", county:"San Joaquin", entity_type:"city", physical_pdf_page:"4",
    source_id:"source-de77eeea2d362099", source_pdf:"city.pdf", official_source_url:"https://example.org/city.pdf",
    source_sha256:"de77eeea2d3620997e3a50a4f7acd24c90cf092b46a02ca250feb434634e1d40",
    outlined_figure_pdf:"fees.pdf", outlined_figure_sha256:"c".repeat(64), value_usd:"100"};
  const pick = (changes) => {
    const item = {...tracy,...changes};
    const model = buildModel([], [{...item, receiving_entity:"Tracy city", physical_page_count:"4"}], []);
    return supportingEvidence(model, {"City of Tracy":{detail:"Collected for another agency.", rows:[item]}}, "county");
  };
  assert.equal(pick({}).row.receiving_entity,"San Joaquin County");
  for (const changes of [{source_id:"unknown"}, {county:"other"}, {source_sha256:"d".repeat(64)},
    {source_jurisdiction:"Tracy city"}, {entity_type:"county"}]) assert.equal(pick(changes),null);
}

{
  const {supportingEvidence} = await import("../lib/source-figures.js");
  const name = "City of Fairfield";
  const id = "fairfield-city-2004-05-city-projects-development-fees-05c7bb8f0daa";
  const row = {record_id:id, figure_group_id:id, included_in_totals:false, scope:"separate_revenue",
    source_jurisdiction:name, receiving_entity:name, county:"Solano", entity_type:"city", fiscal_year:"2004-05",
    source_id:"fairfield-city-05c7bb8f0daa", source_pdf:"audit.pdf", official_source_url:"https://example.org/audit.pdf",
    source_sha256:"05c7bb8f0daadb9074a6698a683c88747f269a8d042d3e48a253b21e49dad5e2",
    physical_pdf_page:"121", outlined_figure_pdf:"mark.pdf", outlined_figure_sha256:"3".repeat(64),
    fee_program:"City Projects Development Fees", value_usd:"10829438"};
  const pick = (changes, receiver = "Fairfield city") => {
    const item = {...row,...changes};
    const model = buildModel([], [{...item, receiving_entity:receiver, physical_page_count:"413"}], []);
    const scope = {[name]:{detail:"Comparison on an accrual basis.", rows:[item]}};
    const result = supportingEvidence(model,scope,item.record_id);
    assert.equal(model.figures.length,0);
    assert.equal(model.figureById.size,0);
    return result;
  };
  assert.equal(pick({}).page,121);
  assert.equal(pick({}).doc.receiving_entity,"Fairfield city");
  assert.equal(pick({},"Other city"),null);
  for (const changes of [{record_id:"other",figure_group_id:"other"}, {figure_group_id:"other"},
    {source_id:"other"}, {source_sha256:"5".repeat(64)}, {source_jurisdiction:"Other city"},
    {receiving_entity:"Other city"}, {county:"other"}, {entity_type:"county"}, {fiscal_year:"2005-06"},
    {fee_program:"Water"}, {physical_pdf_page:"120"}, {value_usd:"10807000"}, {scope:"collections"},
    {included_in_totals:true}]) assert.equal(pick(changes),null);
}
