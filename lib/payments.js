// Fees charged per permit on a jurisdiction's page: data/fees-charged-per-permit.csv, the fees
// each permit was charged in the spreadsheets an agency sent in reply to a Public Records Act
// request, added up per permit, then the median and spread by year and type of development.
// Loaded the first time a page that could show it opens; a release without the file shows nothing.

import { el } from "./dom.js";
import { parseCsvObjects } from "./csv.js";
import { STATS_ASSESSMENT_SOURCES, getAssessedSource, assessedLandUseTag } from "./fee-assessment-summary.js";
import { fmtSum, fmtFy, fmtInt, splitChoice, landUseFilterLabel } from "./model.js";
import { filterBoxButton, refreshFilterBoxes } from "./filter-box.js";

export const PERMITS_PATH = "data/fees-charged-per-permit.csv";
export const ASSESSMENT_PATH = STATS_ASSESSMENT_SOURCES[0].path;
export const PAYMENT_PATH = "data/fee-payment-land-use-tags.json";
const NEEDED = ["agency", "fiscal_year", "development_type", "measure", "permits", "median_usd", "p25_usd", "p75_usd",
  "min_usd", "max_usd", "fees_counted"];
const ORDER = ["Single family", "New home (production)", "Accessory dwelling unit", "Multifamily or attached",
  "Residential, type not printed", "Nonresidential", "Nonresidential, type not printed", "Mixed types", "Type not printed"];

const DATE_LABELS = new Map([
  ["payment_date", "Payment"], ["transaction_date", "Transaction"],
  ["charge_date", "Fee"], ["application_date", "Application"],
  ["issue_date", "Permit issue"], ["record_date", "Record"], ["undated", "Undated"],
]);

export function permitDateLabel(row) {
  const date = DATE_LABELS.get(row.dateBasis);
  if (!date) return row.fy ? "Unspecified" : "Undated";
  return date;
}

let data = null;
let loading = null;
const paymentLoads = new WeakMap();

function permitAmount(value) {
  if (value == null || !String(value).trim()) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function parsePermits(text) {
  const { columns, rows } = parseCsvObjects(text);
  const missing = NEEDED.filter((c) => !columns.includes(c));
  if (missing.length) throw new Error(`fees-charged-per-permit.csv is missing columns: ${missing.join(", ")}`);
  const byAgency = new Map();
  for (const r of rows) {
    if (columns.includes("date_basis")) {
      if (!DATE_LABELS.has(r.date_basis) || (r.date_basis === "undated") !== !r.fiscal_year
          || (r.measure === "paid") !== (r.date_basis === "payment_date")
          || (r.measure === "paid amount by issue date" && r.date_basis !== "issue_date")
          || (r.measure === "transaction activity") !== (r.date_basis === "transaction_date"))
        throw new Error("Inconsistent permit date for " + r.agency);
    }
    if (!byAgency.has(r.agency)) byAgency.set(r.agency, []);
    byAgency.get(r.agency).push({
      fy: r.fiscal_year, dateBasis: r.date_basis, dateField: r.date_field, type: r.development_type, typesAsPrinted: r.types_as_printed || "", agency: r.agency, measure: r.measure, permits: Number(r.permits),
      median: permitAmount(r.median_usd), p25: permitAmount(r.p25_usd), p75: permitAmount(r.p75_usd),
      min: permitAmount(r.min_usd), max: permitAmount(r.max_usd), covers: r.fees_counted,
    });
  }
  return byAgency;
}

// Types in a fixed order (single family first), then years oldest first, undated last.
export function orderRows(rows) {
  const rank = (t) => (ORDER.includes(t) ? ORDER.indexOf(t) : ORDER.length);
  return [...rows].sort((a, b) => rank(a.type) - rank(b.type) || a.type.localeCompare(b.type)
    || (a.fy ? (b.fy ? a.fy.localeCompare(b.fy) : -1) : (b.fy ? 1 : 0)) || a.measure.localeCompare(b.measure));
}

const span = (a, b) => !Number.isFinite(a) || !Number.isFinite(b) ? "—"
  : (Math.round(a) === Math.round(b) ? fmtSum(a) : `${fmtSum(a)} to ${fmtSum(b)}`);

export function sortAssessmentRows(rows, key, direction, read = (row) => row[key]) {
  if (!["low", "high"].includes(direction)) return rows;
  return [...rows].sort((a, b) => {
    const av = read(a), bv = read(b);
    const exists = (v) => Number.isFinite(v) || (typeof v === "string" && v.trim() !== "");
    const aOk = exists(av), bOk = exists(bv);
    if (aOk !== bOk) return aOk ? -1 : 1;
    if (aOk && av !== bv) {
      const order = typeof av === "number" && typeof bv === "number" ? av - bv : String(av).localeCompare(String(bv));
      if (order) return direction === "high" ? -order : order;
    }
    return (a.program || a.tag || a.type || "").localeCompare(b.program || b.tag || b.type || "")
      || (a.source || a.typesAsPrinted || "").localeCompare(b.source || b.typesAsPrinted || "")
      || (a.fy || "").localeCompare(b.fy || "");
  });
}

function chargeSort(label, initialLabel, onChange) {
  const select = el("select", { onchange: (event) => onChange(event.currentTarget.value) },
    el("option", { value: "", text: initialLabel }),
    el("option", { value: "high", text: "Highest first" }),
    el("option", { value: "low", text: "Lowest first" }));
  return { label: el("label", {}, label, " ", select), select };
}

const ariaChargeSort = (direction) => direction === "high" ? "descending"
  : direction === "low" ? "ascending" : "none";

function load(ctx) {
  if (!loading) {
    loading = ctx.fetchText(PERMITS_PATH).then((t) => { data = parsePermits(t); }, (err) => {
      if (!/HTTP 404/.test(String(err && err.message))) throw err;
      data = new Map();
    });
    loading.catch(() => { loading = null; });
  }
  return loading;
}

// Fills box on a jurisdiction's page; nothing for an agency the file leaves out.
export function renderEntityPayments(box, entity, ctx) {
  const loadStats = data ? Promise.resolve() : load(ctx);
  const source = STATS_ASSESSMENT_SOURCES.find(s => s.agency === entity.name);
  const amounts = source ? getAssessedSource(ctx.fetchText, source).then(rows => rows.map(assessmentDetail)) : [];
  const paid = entity.name === "City of Reedley" ? loadPayments(ctx.fetchText) : [];
  Promise.allSettled([loadStats, amounts, paid]).then(([stats, charges, payments]) => {
    if (!box.isConnected) return;
    const rows = stats.status === "fulfilled" ? data.get(entity.name) || [] : [];
    const assessed = charges.status === "fulfilled" ? charges.value : [];
    const paymentRows = payments.status === "fulfilled" ? payments.value : [];
    const failures = [stats, charges, payments].filter(r => r.status === "rejected");
    box.replaceChildren(...sections(rows, assessed, source), ...paymentSection(paymentRows),
      ...failures.map(r => el("p", { class: "muted", role: "alert", text: "Could not load permit fee evidence. " + r.reason?.message })));
  });
}

function loadPayments(fetchText) {
  if (!paymentLoads.has(fetchText)) {
    const p = Promise.resolve().then(() => fetchText(PAYMENT_PATH)).then(parsePermitPayments);
    paymentLoads.set(fetchText, p);
    p.catch(() => paymentLoads.delete(fetchText));
  }
  return paymentLoads.get(fetchText);
}

const CHARGE_GROUPS = new Map([
  ["residential", "Residential"], ["nonresidential", "Non-residential"],
  ["mixed", "Mixed"], ["unknown", "Unknown"],
]);
const CHARGE_TAGS = new Map([
  ["Single family", ["residential", "single-family", "Single family"]],
  ["New home (production)", ["residential", "production-home", "New home (production)"]],
  ["Accessory dwelling unit", ["residential", "adu", "Accessory dwelling unit"]],
  ["Multifamily or attached", ["residential", "multifamily-attached", "Multifamily or attached"]],
  ["Residential, type not printed", ["residential", "unspecified", "Residential subtype not specified"]],
  ["Nonresidential", ["nonresidential", "unspecified", "Nonresidential subtype not specified"]],
  ["Nonresidential, type not printed", ["nonresidential", "unspecified", "Nonresidential subtype not specified"]],
  ["Mixed types", ["mixed", "mixed", "Mixed types"]],
]);
const COMMERCIAL_CHARGE_LABELS = new Map([
  ["City of Waterford", new Set(["Commercial Permit", "NEWCOMM", "NEWCOMM; RETAIL"])],
  ["City of Redlands", new Set(["B-Commercial | B-Commercial Additions | B-Commercial Landscape | B-Commercial Miscellaneous"])],
]);

export function permitChargeTag(row) {
  if (row.measure !== "charged") return null;
  let [parent, child, tag] = CHARGE_TAGS.get(row.type) || ["unknown", "not-printed", "Type not established"];
  // An aggregate with a label list cannot be apportioned across its labels.
  // These exact source bundles consist entirely of commercial-record types.
  if (row.type === "Nonresidential" && COMMERCIAL_CHARGE_LABELS.get(row.agency)?.has(row.typesAsPrinted)) {
    child = "commercial";
    tag = "Commercial";
  }
  // Preserve and surface disagreement; do not infer the use from one word.
  if (row.agency === "City of Waterford" && row.typesAsPrinted === "Commercial Multiples Permit") {
    [parent, child, tag] = ["unknown", "ambiguous", "Conflicting source label"];
  }
  return { parent, leaf: parent + "/" + child, tag };
}

export function filterPermitCharges(rows, raw) {
  const selected = new Set(splitChoice(raw));
  return rows.flatMap(row => {
    const tag = permitChargeTag(row);
    return tag && (!selected.size || selected.has(tag.parent) || selected.has(tag.leaf)) ? [{ ...row, ...tag }] : [];
  });
}

export function permitChargeOptions(rows) {
  const groups = new Map();
  for (const row of filterPermitCharges(rows, "")) {
    if (!groups.has(row.parent)) groups.set(row.parent, { count: 0, children: new Map() });
    const g = groups.get(row.parent);
    g.count++;
    if (!g.children.has(row.leaf)) g.children.set(row.leaf, { value: row.leaf, label: row.tag, count: 0 });
    g.children.get(row.leaf).count++;
  }
  return [...CHARGE_GROUPS].flatMap(([value, label]) => {
    const g = groups.get(value);
    return g ? [{ value, label, count: g.count, children: [...g.children.values()]
      .sort((a, b) => a.label.localeCompare(b.label)) }] : [];
  });
}

// Exact issuer-code mapping in this source-specific assessment extract.
// Other permit summaries and payments do not inherit this classification.
const ASSESSMENT_CODES = new Map([
  ["NEWSFR", ["residential", "single-family", "Single family"]],
  ["NEWMFR", ["residential", "multifamily-attached", "Multifamily or attached"]],
  ["NEWCOMM", ["nonresidential", "commercial", "Commercial"]],
]);
// The permit median and exact charge rows share a filter. Retain the issuer
// code even when a reviewed row has a more specific description than a median.
function assessmentDetail(r) {
  let leaf = assessedLandUseTag(r);
  let tag = landUseFilterLabel(leaf);
  if (r.entity === "City of Waterford") {
    const type = ASSESSMENT_CODES.get(r.label);
    if (!type || type[0] !== r.parent) throw Error("Unverified Waterford permit type");
    leaf = r.parent + "/" + type[1];
    tag = type[2];
  } else if (r.entity === "City of Oakland") {
    tag = "Housing component confirmed";
  } else if (r.parent === "mixed") {
    leaf = "mixed/mixed";
    tag = "Combined uses";
  }
  return { ...r, leaf, tag, source: r.label };
}

const PAID_LABELS = new Map([
  ["SINGLE FAMILY DWELLING", ["residential", "single-family-dwelling", "Single family"]],
  ["MULTI-FAMILY", ["residential", "multifamily", "Multifamily"]],
  ["COMMERCIAL", ["nonresidential", "commercial-building", "Commercial"]],
  ["CHURCHES", ["nonresidential", "religious-assembly", "Religious assembly"]],
  ["INDUSTRIAL", ["nonresidential", "industrial", "Industrial"]],
  ["PUBLIC BUILDINGS", ["nonresidential", "public-building", "Public building"]],
  ["EDUCATIONAL", ["nonresidential", "education", "Education"]],
]);
const PAID_FILES = [
  "644b17c3f03053e480f7b5e79528b6e7936ef099d913fc7343481526ad538923",
  "81e40e1e40d2609d2d51c4252016801924f7e9bfc1967a55b9e382c9910ec63f",
];
const PAID_CONTROLS = new Map([
  ["2022-23", [13, 26660815, true]], ["2023-24", [148, 280698706, false]],
  ["2024-25", [50, 144533706, false]], ["2025-26", [5, 6251712, false]],
  ["2026-27", [44, 40548720, true]],
]);

export function parsePermitPayments(text) {
  const doc = JSON.parse(text);
  const files = Object.values(doc?.evidence_scope?.source_sha256 || {}).sort();
  if (doc?.schema_version !== 1 || !Array.isArray(doc.rows) || files.length !== PAID_FILES.length ||
      files.some((hash, i) => hash !== PAID_FILES[i])) throw Error("Unrecognized payment evidence");
  const keys = new Set();
  const rows = doc.rows.map(r => {
    const fy = r.fiscal_year, source = r.land_use_label_as_printed;
    const program = r.fee_program_as_printed;
    const [parent, subtype, tag] = PAID_LABELS.get(source) || [];
    const key = JSON.stringify([fy, source]);
    if (r.agency !== "City of Reedley" || r.measure !== "paid" || r.date_basis !== "payment_date" ||
        r.land_use_source_field !== "Occupancy Type" || program !== "Development Impact Fee - Enter Amount" ||
        !PAID_CONTROLS.has(fy) || r.partial_fiscal_year !== PAID_CONTROLS.get(fy)[2] ||
        !parent || r.land_use_rollup?.toLowerCase() !== parent || r.land_use_subtag_key !== subtype ||
        !Number.isSafeInteger(r.payment_line_count) || r.payment_line_count < 1 ||
        !Number.isSafeInteger(r.paid_cents) || r.paid_cents < 1 || keys.has(key))
      throw Error("Unverified Reedley payment record");
    keys.add(key);
    return { fy, source, program, parent, tag, leaf: parent + "/" + subtype, partial: r.partial_fiscal_year,
      count: r.payment_line_count, cents: r.paid_cents };
  });
  for (const [fy, [n, cents]] of PAID_CONTROLS) {
    const cohort = rows.filter(r => r.fy === fy);
    if (cohort.reduce((sum, r) => sum + r.count, 0) !== n || cohort.reduce((sum, r) => sum + r.cents, 0) !== cents)
      throw Error("Reedley payments differ from the reviewed export");
  }
  return rows;
}

const assessmentUsd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export function parseAssessments(text) {
  const payload = JSON.parse(text);
  if (payload?.schema_version !== 1 || !Array.isArray(payload.rows))
    throw Error("Unrecognized fee assessment evidence");
  const byAgency = new Map();
  for (const r of payload.rows) {
    if (r.agency !== "City of Waterford" || r.measure !== "charged on permit" || r.date_basis !== "issue_date" ||
        r.land_use_source_field !== "Code" || !/^[0-9]{4}-[0-9]{2}$/.test(r.fiscal_year) ||
        !Number.isSafeInteger(r.assessed_cents) || !Number.isSafeInteger(r.assessment_line_count) || r.assessment_line_count < 1)
      throw Error("Invalid Waterford permit fee assessment evidence");
    const source = r.land_use_label_as_printed;
    const [parent, child, tag] = ASSESSMENT_CODES.get(source) || ["unknown", "not-printed", "Type not established"];
    if (!byAgency.has(r.agency)) byAgency.set(r.agency, []);
    byAgency.get(r.agency).push({ parent, leaf: parent + "/" + child, tag, source, fy: r.fiscal_year,
      program: r.fee_program_as_printed || "", count: r.assessment_line_count, cents: r.assessed_cents,
      partial: r.partial_fiscal_year === true });
  }
  return byAgency;
}

// Independent column and sort state: these tables report different quantities.
function permitGrid(id, label, columns, defaultCount, amountKey, amountLabel, unsortedLabel, target, caption) {
  const preference = "mfa:permit-columns:" + id + ":v1";
  const optional = columns.slice(1);
  let visible = new Set(columns.slice(1, defaultCount).map(([key]) => key));
  try {
    const saved = JSON.parse(localStorage.getItem(preference));
    if (Array.isArray(saved)) visible = new Set(optional.map(([key]) => key).filter((key) => saved.includes(key)));
  } catch {}
  let rows = [], key = "", direction = "";
  const amount = chargeSort(amountLabel, unsortedLabel, (value) => {
    key = value ? amountKey : "";
    direction = value;
    if (value && !visible.has(amountKey)) {
      visible.add(amountKey);
      checks.get(amountKey).checked = true;
      saveColumns();
    }
    draw();
  });
  const checks = new Map();
  function saveColumns() {
    try { localStorage.setItem(preference, JSON.stringify([...visible])); } catch {}
  }
  const options = el("details", { class: "schedules-column-menu" }, el("summary", { class: "btn", text: "Columns", "aria-label": "Columns: " + label }),
    el("div", { class: "sched-column-options" }, optional.map(([field, title]) => {
      const box = el("input", { type: "checkbox", checked: visible.has(field), onchange: (event) => {
        if (event.currentTarget.checked) visible.add(field);
        else {
          visible.delete(field);
          if (key === field) key = direction = "";
        }
        saveColumns();
        draw();
      } });
      checks.set(field, box);
      return el("label", { class: "cf-row" }, box, " ", title);
    }), el("button", { class: "btn", type: "button", text: "Reset columns", onclick: () => {
      visible = new Set(columns.slice(1, defaultCount).map(([field]) => field));
      for (const [field, box] of checks) box.checked = visible.has(field);
      if (key !== "fy" && !visible.has(key)) key = direction = "";
      saveColumns();
      draw();
    } })));
  function draw(focusKey) {
    amount.select.value = key === amountKey ? direction : "";
    const shown = columns.filter(([field]) => field === "fy" || visible.has(field));
    const active = shown.find(([field]) => field === key);
    const sorted = active ? sortAssessmentRows(rows, key, direction, active[2]) : rows;
    const headers = new Map();
    target.replaceChildren(el("table", { class: "grid payments-list", "aria-label": label },
      caption && el("caption", { text: caption }),
      el("thead", {}, el("tr", {}, shown.map(([field, title, , , numeric, , hint]) => {
        const selected = field === key;
        const button = el("button", { class: "th-btn", type: "button", text: title, title: hint, onclick: () => {
          direction = selected ? (direction === "high" ? "low" : "high") : (numeric ? "high" : "low");
          key = field;
          draw(field);
        } });
        headers.set(field, button);
        return el("th", { scope: "col", class: "sortable" + (numeric ? " num" : "") + (selected ? (direction === "high" ? " sort-desc" : " sort-asc") : ""),
          "aria-sort": selected ? ariaChargeSort(direction) : "none" }, button);
      }))),
      el("tbody", {}, sorted.map((row) => el("tr", {}, shown.map(([field, , read, display, numeric, title]) => {
        const value = (display || read)(row);
        return el(field === "fy" ? "th" : "td", { scope: field === "fy" ? "row" : null, class: numeric ? "num" : null,
          title: title?.(row), text: value == null || value === "" ? "-" : value });
      }))))));
    if (focusKey) headers.get(focusKey)?.focus({ preventScroll: true });
  }
  return { controls: [amount.label, options], setRows: (all) => { rows = all; draw(); } };
}

function chargeSection(rows, assessed, source) {
  const all = filterPermitCharges(rows, "");
  if (!all.length && !assessed.length) return [];
  const options = permitChargeOptions(rows);
  const status = el("p", { class: "muted", role: "status" });
  const result = el("div", { class: "table-scroll" });
  const amountTable = el("div", { class: "table-scroll" });
  const root = el("section", { class: "permit-charge-evidence" });
  let raw = "";
  const spec = {
    key: "permit-charge-use", label: "Land use", tree: true, sort: "given", preserveParentSelection:true,
    options: () => options, get: () => raw,
    apply: (value) => { raw = value; draw(); refreshFilterBoxes(root); },
  };
  for (const r of assessed) {
    let gr = options.find(o => o.value === r.parent);
    if (!gr) {
      gr = {value:r.parent, label:CHARGE_GROUPS.get(r.parent), children:[]};
      options.push(gr);
    }
    if (!gr.children.some(ch => ch.value === r.leaf)) gr.children.push({value:r.leaf, label:r.tag});
  }
  const fiscal = ["fy", "Fiscal year", (r) => r.fy, (r) => r.fy ? fmtFy(r.fy) + (r.partial ? " (partial)" : "") : "-"];
  const medianTable = permitGrid("per-permit", "Per-permit summary", [
    fiscal,
    ["date", "Date used", (r) => r.dateBasis && permitDateLabel(r), permitDateLabel, false, (r) => r.dateField],
    ["parent", "Land use", (r) => CHARGE_GROUPS.get(r.parent)],
    ["tag", "Tag", (r) => r.tag, null, false, (r) => r.type],
    ["typesAsPrinted", "Permit type as printed", (r) => r.typesAsPrinted],
    ["permits", "Permits", (r) => r.permits, (r) => fmtInt(r.permits), true],
    ["median", "Median charge per permit", (r) => r.median, (r) => fmtSum(r.median) || "-", true],
    ["middle", "Middle half", (r) => Number.isFinite(r.p75) ? r.p25 : null, (r) => span(r.p25, r.p75), true, null, "Sort by lower quartile"],
    ["range", "Lowest to highest", (r) => Number.isFinite(r.max) ? r.min : null, (r) => span(r.min, r.max), true, null, "Sort by minimum"],
    ["p25", "25th percentile", (r) => r.p25, (r) => fmtSum(r.p25) || "-", true],
    ["p75", "75th percentile", (r) => r.p75, (r) => fmtSum(r.p75) || "-", true],
    ["min", "Minimum", (r) => r.min, (r) => fmtSum(r.min) || "-", true],
    ["max", "Maximum", (r) => r.max, (r) => fmtSum(r.max) || "-", true],
  ], 9, "median", "Sort median charge per permit", "Permit type and year", result);
  const assessedTable = permitGrid("assessed", "Source assessment amounts", [
    fiscal,
    ["program", "Fee program as printed", (r) => r.program],
    ["source", source?.field === "Code" ? "Permit code as printed" : source?.field === "PTYPENAME" ? "Permit type as printed" : "Unit categories as printed", (r) => r.source],
    ["count", "Fee lines", (r) => r.count, (r) => fmtInt(r.count), true],
    ["cents", "Assessed amount", (r) => r.cents, (r) => assessmentUsd.format(r.cents / 100), true],
    ["parent", "Land use", (r) => CHARGE_GROUPS.get(r.parent)],
    ["tag", "Tag", (r) => r.tag],
  ], 5, "cents", "Sort total assessed amount", "Fiscal year and fee", amountTable,
  "Source assessment amounts by " + ({ issue_date: "permit issue", record_date: "record", date_assessed: "assessment" }[source?.date] || "fiscal") + " year");
  function draw() {
    const list = orderRows(filterPermitCharges(rows, raw));
    const wanted = new Set(splitChoice(raw));
    const lines = assessed.filter(r => !wanted.size || wanted.has(r.parent) || wanted.has(r.leaf));
    status.textContent = [
      all.length ? fmtInt(list.length) + (list.length === 1 ? " summary" : " summaries") : "",
      assessed.length ? fmtInt(lines.reduce((n, row) => n + row.count, 0)) + " fee lines" : "",
    ].filter(Boolean).join(" · ");
    if (all.length) medianTable.setRows(list);
    if (assessed.length) assessedTable.setRows(lines);
  }
  root.append(el("h3", { class: "section-label", text: all.length ? "Fees charged per permit" : "Fees assessed on issued permits" }),
    el("p", { class: "note", text: "Amounts assessed on permits, not payments received. Select a land-use category or an individual tag. Source permit types are shown as printed; a listed group of types is not split into separate counts." }),
    ...[...new Set(all.map(r => r.covers).filter(Boolean))].map(text => el("p", { class: "note", text: text.replace(/[.]+$/, "") + "." })),
    el("div", { class: "toolbar" }, filterBoxButton(spec), ...(all.length ? [medianTable.controls] : [])),
    status, result,
    ...(assessed.length ? [
      el("p", { class: "note", text: source.note }),
      el("p", { class: "note", text: "Amounts sum the displayed fee lines." +
        (all.length ? " The per-permit summary above can cover the same charges." : "") }),
      el("div", { class: "toolbar" }, assessedTable.controls), amountTable,
    ] : []));
  draw();
  return [root];
}

function paymentSection(rows) {
  if (!rows.length) return [];
  const root = el("section", { class: "permit-charge-evidence" });
  const result = el("div", { class: "table-scroll" });
  const status = el("p", { class: "muted", role: "status" });
  const table = permitGrid("paid", "Permit payments by occupancy", [
    ["fy", "Fiscal year", r => r.fy, r => fmtFy(r.fy) + (r.partial ? " (partial)" : "")],
    ["source", "Occupancy as printed", r => r.source],
    ["count", "Payments", r => r.count, r => fmtInt(r.count), true],
    ["cents", "Amount paid", r => r.cents, r => assessmentUsd.format(r.cents / 100), true],
    ["parent", "Land use", r => CHARGE_GROUPS.get(r.parent)],
    ["tag", "Tag", r => r.tag],
    ["program", "Fee as printed", r => r.program],
  ], 4, "cents", "Sort paid amount", "Fiscal year and occupancy", result, "Impact fee payments by payment date");
  let raw = "";
  const options = [...CHARGE_GROUPS].flatMap(([value, label]) => {
    const group = rows.filter(r => r.parent === value);
    const tags = new Map(group.map(r => [r.leaf, r.tag]));
    return !group.length ? [] : [{ value, label, count: group.length,
      children: [...tags].map(([value, label]) => ({ value, label, count: group.filter(r => r.leaf === value).length })) }];
  });
  const spec = { key: "permit-paid-use", label: "Land use", tree: true, sort: "given", preserveParentSelection: true,
    options: () => options, get: () => raw, apply: value => { raw = value; draw(); refreshFilterBoxes(root); } };
  function draw() {
    const wanted = new Set(splitChoice(raw));
    const selected = rows.filter(r => !wanted.size || wanted.has(r.parent) || wanted.has(r.leaf));
    table.setRows(selected);
    status.textContent = fmtInt(selected.reduce((sum,r) => sum + r.count, 0)) + " payments";
  }
  root.append(el("h3", { class: "section-label", text: "Impact fee payments by occupancy" }),
    el("p", { class: "note", text: "Reedley’s export starts in January 2023. The first and last fiscal years are partial. The 50 payments in FY 2024–25 cover 49 permits and appear once here. These records overlap the per-permit summary, ledger and annual figures." }),
    el("div", { class: "toolbar" }, filterBoxButton(spec), table.controls), status, result);
  draw();
  return [root];
}

function sections(rows, assessed, source) {
  return [...chargeSection(rows, assessed, source), ...otherPermitSections(rows.filter(r => r.measure !== "charged"))];
}

function otherPermitSections(rows) {
  if (!rows.length) return [];
  const list = orderRows(rows);
  const bases = new Set(list.map(r => r.dateBasis));
  const notes = [];
  if (bases.has("issue_date")) notes.push("Issue dates group permits by the year of issuance. Payment dates are unavailable for those rows.");
  if (bases.has("application_date")) notes.push("Application dates come from the earlier export. A reused permit number in a different export counts separately.");
  if (bases.has("transaction_date")) notes.push("Transaction dates include payments, withdrawals and refunds.");
  if (bases.has("record_date")) notes.push("The export labels the field Date and does not identify it as a payment date.");
  if (bases.has("undated")) notes.push("Undated charges have no verified payment year.");
  const head = ["Fiscal year", "Date used", "Amount", "Permits", "Median per permit", "Middle half", "Lowest to highest"];
  const body = [];
  let type = null;
  for (const r of list) {
    if (r.type !== type) {
      type = r.type;
      body.push(el("tr", { class: "mx-group" }, el("th", { colspan: head.length, scope: "rowgroup", text: type })));
    }
    body.push(el("tr", {},
      el("th", { scope: "row", text: r.fy ? fmtFy(r.fy) : "—" }),
      el("td", { text: permitDateLabel(r), title: r.dateField || null }),
      el("td", { text: r.measure === "paid amount by issue date" ? "Paid, date unknown"
        : r.measure === "transaction activity" ? "Net activity" : r.measure === "paid" ? "Paid" : "Charged" }),
      el("td", { class: "num", text: fmtInt(r.permits) }),
      el("td", { class: "num", text: fmtSum(r.median) }),
      el("td", { class: "num", text: span(r.p25, r.p75) }),
      el("td", { class: "num", text: span(r.min, r.max) })));
  }
  return [
    el("h3", { class: "section-label", text: "Permit payments and other activity" }),
    ...[...new Set(list.map(r => r.covers))].map(text => el("p", { class: "note", text: text.replace(/[.]+$/, "") + "." })),
    ...(notes.length ? [el("p", { class: "note", text: notes.join(" ") })] : []),
    el("div", { class: "table-scroll" }, el("table", { class: "grid payments-list" },
      el("thead", {}, el("tr", {}, head.map((h, i) => el("th", { class: i >= 3 ? "num" : null, scope: "col", text: h })))),
      el("tbody", {}, body))),
    el("p", { class: "note", text: "Included fee lines for each permit, from the spreadsheets the agency sent in reply to a Public Records Act request, by the type of development its record prints. A multifamily or nonresidential permit can cover many units or a large building, so its total is per permit, not per unit. The earliest included date places the permit in a fiscal year. Later payments can fall in other years. The first and last years may be partial." }),
  ];
}

// Separate from permit statistics and the annual disclosure matrix.
export async function renderRioDellLedger(box, fetchText) {
  try {
    const { rows } = parseCsvObjects(await fetchText("data/rio-dell-ledger.csv"));
    const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
    const table = (label, columns) => {
      const keys = [...Object.keys(columns), "net_usd"];
      return el("div", { class: "table-scroll" }, el("table", { class: "grid payments-list" },
        el("caption", { text: label }),
        el("thead", {}, el("tr", {}, ["Fiscal year", ...Object.values(columns), "Net"].map(
          (text, i) => el("th", { scope: "col", class: i ? "num" : null, text })))),
        el("tbody", {}, rows.map(r => el("tr", {},
          el("th", { scope: "row", text: r.fiscal_year === "Total" ? "Total" : fmtFy(r.fiscal_year) }),
          keys.map(k => el("td", { class: "num", text: usd.format(Number(r[k])) })))))));
    };
    box.replaceChildren(
      el("h3", { class: "section-label", text: "Rio Dell net ledger activity" }),
      el("p", { class: "note", text: "The city’s December 2, 2026 public records response covers January 2014 through November 3, 2026. The first and last years are partial. Both tables show the same credits less debits, including refunds, reversals and transfers. Keep these figures separate from the annual reports above." }),
      table("Net activity by account", { park: "Park in lieu", sewer: "Sewer connection", water: "Water connection", dinsmore: "Dinsmore buy-in", reimbursement: "Northwestern Ave" }),
      el("p", { class: "note", text: "Water includes meter parts. Dinsmore includes application and operating charges. Northwestern Ave includes developer reimbursements and a write-off." }),
      table("Net activity by land use", { residential: "Residential", nonresidential: "Other nonresidential", cannabis: "Nonresidential cannabis", unknown: "Unknown" }));
  } catch (err) {
    if (!/HTTP 404/.test(err.message)) box.replaceChildren(el("p", { class: "muted", text: "Failed to load Rio Dell ledger. " + err.message }));
  }
}

export async function renderSantaCruzLedger(box, fetchText) {
  try {
    const [annual, funds] = await Promise.all(["ledger", "funds"].map(async part =>
      parseCsvObjects(await fetchText("data/santa-cruz-county-" + part + ".csv")).rows));
    const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
    function table(rows, byFund) {
      const headings = ["Fiscal year", ...(byFund ? ["Fund"] : []), "Entries", "Positive", "Negative", "Net"];
      const body = rows.map(r => el("tr", {},
        el("th", { scope: "row", text: r.fiscal_year === "Total" ? "Total" : fmtFy(r.fiscal_year) }),
        ...(byFund ? [el("td", { text: r.fund + " · " + r.fund_title })] : []),
        el("td", { class: "num", text: fmtInt(Number(r.entries)) }),
        ["positive_usd", "negative_usd", "net_usd"].map(k =>
          el("td", { class: "num", text: usd.format(Number(r[k])) }))));
      return el("div", { class: "table-scroll" }, el("table", { class: "grid payments-list" },
        el("caption", { text: byFund ? "Park dedication fees by fund and fiscal year" : "Park dedication fees by fiscal year" }),
        el("thead", {}, el("tr", {}, headings.map(text => el("th", { scope: "col", text })))),
        el("tbody", {}, body)));
    }
    box.replaceChildren(
      el("h3", { class: "section-label", text: "Santa Cruz County park dedication fees" }),
      el("p", { class: "note", text: "The county released 1,095 entries for account 42204 under public records request 26-1311. The last fiscal year runs through October 28, 2026. Both tables show the same entries. These amounts may overlap the annual reports above." }),
      table(annual, false),
      el("details", {}, el("summary", { text: "See the breakdown by fund" }), table(funds, true)));
  } catch (err) {
    if (!/HTTP 404/.test(err.message)) box.replaceChildren(el("p", { class: "muted", text: "Could not load the Santa Cruz County ledger. " + err.message }));
  }
}
