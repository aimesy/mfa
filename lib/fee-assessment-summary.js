// Actual issued-permit fee-line aggregates; never cash receipts or per-permit means.
import { el } from "./dom.js";
import { fmtFy, fmtInt, landUseTree, matchesLandUse, landUseFilterLabel } from "./model.js";
import { filterBoxButton, refreshFilterBoxes } from "./filter-box.js";
import { compareSummaryRows } from "./fee-summary.js";

export const STATS_ASSESSMENT_SOURCES = [
  {
    "path": "data/fee-assessment-land-use-tags.json",
    "agency": "City of Juniper Basin",
    "date": "issue_date",
    "sha": "221b4af55a2ad60a957358d5d8ad0b7758d20ddcaf16ab32a79b6f607de8f513",
    "field": "Code"
  },
  {
    "path": "data/fee-assessment-land-use-tags-ventura.json",
    "agency": "City of Cobalt Marsh",
    "date": "record_date",
    "sha": "556881bd77f94a9600f4ec7ad9004c93b56fab24d051e33ad1478db277765344",
    "field": "PTYPENAME"
  }
];

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const usd = (c) => c == null ? "\u2014" : money.format(c / 100);
const DATE = { issue_date: "Permit issue date", record_date: "Fee report record date" };
const GROUP = { residential: "Residential", nonresidential: "Nonresidential", mixed: "Mixed", unknown: "Unknown" };

export function parseStatsAssessedRows(text, source) {
  const doc = JSON.parse(text);
  if (doc.schema_version !== 1 || !Array.isArray(doc.rows)) throw Error("Unsupported permit assessment file");
  const keys = new Set();
  return doc.rows.map(r => {
    const fy = /^(\d{4})-(\d{2})$/.exec(r.fiscal_year || "");
    const parent = String(r.land_use_rollup || "").toLowerCase();
    if (r.agency !== source.agency || r.source_sha256 !== source.sha || r.measure !== "charged on permit" ||
        r.date_basis !== source.date || r.land_use_source_field !== source.field || !Object.hasOwn(GROUP,parent) ||
        !fy || (+fy[1]+1)%100 !== +fy[2] ||
        !Number.isSafeInteger(r.assessed_cents) || !Number.isSafeInteger(r.assessment_line_count) || r.assessment_line_count < 1 ||
        !r.fee_program_as_printed || !r.land_use_group_key || !r.land_use_subtag_key || !r.land_use_label_as_printed ||
        typeof r.partial_fiscal_year !== "boolean")
      throw Error("Unverified permit assessment row");
    const id = JSON.stringify([source.sha,r.fiscal_year,r.fee_program_as_printed,r.land_use_group_key,r.land_use_subtag_key,
      r.land_use_label_as_printed,r.partial_fiscal_year]);
    if (keys.has(id)) throw Error("Duplicate permit assessment evidence");
    keys.add(id);
    return { id, entity: r.agency, entityType: "city", fy: r.fiscal_year, dateBasis: r.date_basis,
      program: r.fee_program_as_printed, parent, group: r.land_use_group_key, tag: r.land_use_subtag_key,
      label: r.land_use_label_as_printed, cents: r.assessed_cents, count: r.assessment_line_count, partial: r.partial_fiscal_year };
  });
}

// These are the normalized subtags attached to the reviewed source rows.
const ASSESSED_LAND_TAGS = new Map([
  ["single-family-dwelling","residential/single-family"],["multifamily","residential/multifamily"],
  ["residential-unspecified","residential/unspecified"],["commercial-building","nonresidential/commercial"],
  ["mixed-commercial-residential","mixed/combined"],["encroachment-use-not-stated","unknown/unspecified"],
]);
export function assessedLandUseTag(r) {
  const mapped = ASSESSED_LAND_TAGS.get(r.tag);
  if (mapped?.startsWith(r.parent + "/")) return mapped;
  return r.parent === "mixed" ? "mixed/combined" : r.parent + "/unspecified";
}

export function summarizeAssessedRows(rows, byProgram = false) {
  const keys = new Set(), groups = new Map();
  for (const r of rows) {
    if (keys.has(r.id)) throw Error("Overlapping assessment sources");
    keys.add(r.id);
    const program = byProgram ? r.program : "";
    // Different agency sources, periods, date bases, and land-use classes are
    // never pooled. One fee line is not one permit.
    const id = JSON.stringify([r.entity,r.fy,r.dateBasis,r.group,r.partial,program]);
    const prior = groups.get(id) || { id, entity:r.entity,fy:r.fy,date:DATE[r.dateBasis],use: GROUP[r.group] ||
      (r.group === "commercial" ? "Commercial" : GROUP[r.parent]), program, partial:r.partial,sum:0,n:0, labels:new Set() };
    prior.sum += r.cents; prior.n += r.count; prior.labels.add(r.label);
    if (!Number.isSafeInteger(prior.sum) || !Number.isSafeInteger(prior.n)) throw Error("Integer overflow in assessment summary");
    groups.set(id,prior);
  }
  return [...groups.values()].map(({labels,...r}) => ({ ...r, mean: r.n ? r.sum/r.n : null,
    printed:[...labels].sort((a,b)=>a.localeCompare(b)).join(" | ") }));
}

const cache = new WeakMap();
export function getStatsAssessmentRows(fetchText) {
  if (!cache.has(fetchText)) {
    const p = Promise.all(STATS_ASSESSMENT_SOURCES.map(source =>
      Promise.resolve().then(() => fetchText(source.path)).then(text => parseStatsAssessedRows(text, source),
        err => { if (/HTTP 404/.test(String(err?.message))) return []; throw err; })
    )).then(x => x.flat());
    cache.set(fetchText,p);
    p.catch(() => cache.delete(fetchText));
  }
  return cache.get(fetchText);
}

const sort = ["fy","descending"];
let split = false;
const fields = [["entity","Jurisdiction",x=>x],["fy","Fiscal year",fmtFy],["date","Date used",x=>x],
  ["use","Land use",x=>x],["printed","Issuer labels",x=>x],["n","Fee lines",fmtInt,true],
  ["sum","Sum charged",usd,true],["mean","Mean / fee line",usd,true]];

export function renderAssessedSummaryTable({ fetchText, selectRow = () => true, unavailable = "" }) {
  const status = el("p", { class: "muted", "aria-live":"polite",
    text: unavailable || "Loading reviewed permit assessment evidence\u2026" });
  const content = el("div");
  const root = el("section", { class: "stats-block" }, el("h3", { class: "section-label", text: "Actual fees charged on permits" }),
    el("p", { class:"muted", text:"Reviewed assessed fee lines only, not receipts or modeled home costs. Averages are per fee line, not per permit. Amounts cover only records on file; partial or unavailable data is not zero." }),status,content);
  if (unavailable) return root;
  getStatsAssessmentRows(fetchText).then(all => {
    const scoped = all.filter(selectRow);
    if (!scoped.length) { status.textContent = "No reviewed permit-charge records for this selection."; return; }
    const control = el("input", { type:"checkbox", checked:split });
    const container = el("div", {class:"table-scroll"});
    let tbody;
    let groups = [], scope = "";
    const spec = {key:"assessment-land-use",label:"Land use",tree:true,sort:"given",preserveParentSelection:true,
      text:landUseFilterLabel, get:()=>scope,
      note:"Reviewed permit assessments only. The original issuer label stays in the table.",
      options:()=>landUseTree(scoped,assessedLandUseTag,scope),
      apply:value=>{scope=value;draw();refreshFilterBoxes(root);}};

    let headers;
    function populate() {
      for (const [key, head] of headers) {
        const active = sort[0] === key;
        head.setAttribute("aria-sort", active ? sort[1] : "none");
        head.classList.toggle("sort-asc",active && sort[1] === "ascending");
        head.classList.toggle("sort-desc",active && sort[1] === "descending");
      }
      const sorted = [...groups].sort((a,b) => compareSummaryRows(a,b,...sort));
      const columns = split ? [...fields.slice(0,4),["program","Fee program",x=>x],...fields.slice(4)] : fields;
      tbody.replaceChildren(...sorted.map(r => el("tr",{},columns.map(([k,,f,num]) => el("td", {
        class:num ? "num" : undefined, text:k === "fy" && r.partial ? f(r[k]) + " (partial)" : f(r[k]),
      })))));
    }
    function draw() {
      groups = summarizeAssessedRows(scoped.filter(r=>matchesLandUse(scope,assessedLandUseTag(r))),split);
      status.textContent = fmtInt(groups.length) + " groups";
      const columns = split ? [...fields.slice(0,4),["program","Fee program",x=>x],...fields.slice(4)] : fields;
      if (!columns.some(([key]) => key === sort[0])) sort.splice(0,2,"fy","descending");
      headers = new Map();
      tbody = el("tbody");
      const tr = el("tr");
      for (const [key,name,,num] of columns) {
        const head = el("th",{scope:"col",class:"sortable" + (num?" num":"")},el("button",{type:"button",class:"th-btn",
          onclick:() => { if (sort[0] === key) sort[1] = sort[1] === "ascending" ? "descending":"ascending";
            else sort.splice(0,2,key,num?"descending":"ascending"); populate(); }},
          el("span",{class:"col-label",text:name})));
        headers.set(key,head); tr.append(head);
      }
      container.replaceChildren(el("table",{class:"grid","aria-label":"Assessed fee-line summary"},el("thead",{},tr),tbody));
      populate();
    }
    control.addEventListener("change",() => { split=control.checked; draw(); });
    content.append(el("div",{class:"toolbar"},filterBoxButton(spec),el("label",{},control," Break down by fee program")),container);
    draw();
  }).catch(() => { status.textContent = "Reviewed permit-charge evidence could not be loaded for this selection."; });
  return root;
}
