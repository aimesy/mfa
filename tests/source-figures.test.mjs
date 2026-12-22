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
  officialUrl: (_source, page) => "/official#page=" + page,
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
pageBtn.props.onclick();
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
