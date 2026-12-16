// Schedules tab: the fee rates each agency prints for new development, from
// data/fee-schedules.csv, loaded the first time the tab opens. Until the
// release carries that file the tab says so and shows nothing else. Every
// string reaches the page through el(), so through textContent or attributes.
// The statewide table filters through checkbox boxes (agencies, county, fee
// type, basis, purpose, category, status) and the shared district boxes; one agency's
// schedule opens from its name. URL parameters (app.js): sc plus each
// SELECTION_KEYS key; the SELECTION_PARTS keys take values joined by "|".

import { el } from "./dom.js";
import { fmtInt, entityTypeLabel, NONE, splitChoice } from "./model.js";
import { categoryLabel } from "./taxonomy.js";
import {
  SCHEDULES_PATH, SCHEDULE_COLUMNS, FEE_TYPES, BASES, PURPOSES, RATE_STATUSES, FILTER_FIELDS, LAND_USES,
  scheduleCoverage, scheduleSubtotals, acreageRate, percentRate, displayRate, parseSchedules, buildSchedules, filterSchedules, sortSchedules, groupByPurpose, evidenceFor,
  scheduleCategory, scheduleCategoryOptions, isScheduleCategory,
  conditionParts, footnoteParts, scheduleStats, feeTypeLabel, purposeLabel, basisLabel, statusLabel, landUseLabel,
} from "./schedules.js";
import { EXAMPLES_PATH, EXAMPLES, SCHOOL_RATE, parseExamples, filterExample, money, schoolFee } from "./schedule-examples.js";

export const NOT_PUBLISHED = "Fee schedules are not yet published.";
const PAGE_SIZE = 200;
// agency opens one agency's schedule; agencies filters the statewide table.
const DEFAULTS = {
  agency: "", agencies: "", q: "", county: "", type: "", basis: "", purpose: "", category: "", status: "", sort: "agency", dir: "asc", page: 1,
};

let data = null;
let loadPromise = null;
const selection = { ...DEFAULTS };
let searchTimer = 0;
let host = null;

// The selection keys a caller may set or read back (for the address bar).
export const SELECTION_KEYS = Object.keys(DEFAULTS);

// The keys that take several values joined by "|", with the test each part
// of a link must pass; an old link's single value is a list of one.
const inCodes = (list) => {
  const set = new Set(list.map(([k]) => k));
  return (v) => set.has(v);
};
export const SELECTION_PARTS = {
  agencies: (v) => v.length <= 300,
  county: (v) => v === NONE || v.length <= 100,
  type: inCodes(FEE_TYPES),
  basis: (v) => v === NONE || inCodes(BASES)(v),
  purpose: inCodes(PURPOSES),
  category: isScheduleCategory,
  status: inCodes(RATE_STATUSES),
};

// On a phone the boxes fold behind Filters; the tab redraws on each change,
// so whether they are open is kept here.
let filtersOpen = false;

function loadSchedules(ctx) {
  if (!loadPromise) {
    loadPromise = ctx.fetchText(SCHEDULES_PATH).then(async (text) => {
      const { rows, rejected } = parseSchedules(text);
      // The example homes are optional: a release without the file shows the rates alone.
      const examples = await ctx.fetchText(EXAMPLES_PATH).then(parseExamples, () => new Map());
      const confirmations = await ctx.fetchText("data/fee-schedule-confirmations.json")
        .then(JSON.parse).catch(() => []);
      const regional = await ctx.fetchText("data/regional-schedules.json")
        .then(JSON.parse).catch(() => []);
      data = { built: buildSchedules(rows), rejected, examples, confirmations: Array.isArray(confirmations) ? confirmations : [], regional: Array.isArray(regional) ? regional : [] };
      return data;
    }, (err) => {
      // The release has not published the file yet: say so instead of failing.
      if (/HTTP 404/.test(String(err && err.message))) {
        data = { absent: true };
        return data;
      }
      throw err;
    });
    loadPromise.catch(() => { loadPromise = null; });
  }
  return loadPromise;
}

// ctx: fetchText(path), isCurrent(), rerender(), openDoc(sourceId, page),
// officialUrl(raw, page), sourceById (Map); optional agencyHref(name), and
// selection with onSelect(selection) as a pair: when the caller keeps the
// selection (in the address bar), selection holds SELECTION_KEYS on every
// render, a missing or empty key meaning its default, and onSelect hears
// each change before the rerender. app.js's libCtx() adds the filter boxes,
// the district filter, siteLink and siteHref; app.js calls exportSchedules.
export function renderSchedules(content, ctx) {
  seedSelection(ctx);
  host = content;
  const view = el("div", { class: "stats-view schedules-view" });
  content.append(view);
  if (data) {
    fill(view, ctx);
    return;
  }
  view.append(el("p", { class: "muted", text: "Loading fee schedules…" }));
  loadSchedules(ctx).then(() => {
    if (!ctx.isCurrent || ctx.isCurrent()) ctx.rerender();
  }).catch((err) => {
    if (view.isConnected) view.replaceChildren(el("p", { class: "muted", text: `Failed to load fee schedules: ${err.message}` }));
  });
}

function seedSelection(ctx) {
  if (!ctx.selection) return;
  Object.assign(selection, readSelection(ctx.selection));
}

function readSelection(raw) {
  const state = Object.fromEntries(SELECTION_KEYS.map((k) => [k, raw[k] == null || raw[k] === "" ? DEFAULTS[k] : String(raw[k])]));
  state.page = Math.max(1, Math.floor(Number(state.page)) || 1);
  if (state.dir !== "desc") state.dir = "asc";
  return state;
}

// For tests: forget the loaded file and the selection.
export function resetSchedules() {
  data = null;
  loadPromise = null;
  filtersOpen = false;
  Object.assign(selection, DEFAULTS);
}

function change(ctx, patch, { top = false } = {}) {
  Object.assign(selection, patch);
  if (!("page" in patch)) selection.page = 1;
  ctx.onSelect?.({ ...selection });
  ctx.rerender();
  if (top) host?.scrollTo?.(0, 0);
}

// "1 row", "3 rows".
const count = (n, one, many) => `${fmtInt(n)} ${n === 1 ? one : many}`;

// Node.append would print a skipped child as "null"; drop those first.
const append = (node, ...children) => node.append(...children.flat(Infinity).filter((c) => c != null && c !== false));

function fill(view, ctx) {
  if (data.absent) {
    view.append(el("p", { class: "schedules-absent", text: NOT_PUBLISHED }));
    return;
  }
  const agency = selection.agency ? data.built.byName.get(selection.agency) : null;
  if (agency) fillAgency(view, agency, ctx);
  else fillStatewide(view, ctx);
}

function chip(label, control) {
  return el("span", { class: "chip" }, el("label", { class: "chip-lbl", for: control.id, text: label }), control);
}

// ------------------------------------------------------------ filters

// The name districts.json knows an agency by.
const agencyOf = (r) => [r.agency, { type: r.entity_type, county: r.county }];

function districtFilterOn(ctx) {
  const f = ctx.districtFilter?.() || {};
  return Boolean(f.ad || f.sd);
}

// Both views and their example totals start from these same schedule rows.
function listed(ctx, { agency, skip, filters = selection } = {}) {
  const rows = filterSchedules(agency ? agency.rows : data.built.rows, filters, { skip });
  return districtFilterOn(ctx) && ctx.rowPassesDistricts ? rows.filter((r) => ctx.rowPassesDistricts(...agencyOf(r))) : rows;
}

const BOXES = {
  agencies: {
    key: "scagencies", label: "Agency", many: true, text: (v) => v,
    placeholder: "Type an agency name…", hint: "Type an agency name, then tick.",
  },
  county: { key: "sccounty", label: "County", text: (v) => (v === NONE ? "(no county)" : v) },
  type: { key: "sctype", label: "Fee type", text: feeTypeLabel },
  basis: { key: "scbasis", label: "Basis", text: (v) => basisLabel(v === NONE ? "" : v) },
  purpose: { key: "scpurpose", label: "Purpose", text: purposeLabel },
  category: { key: "sccategory", label: "Category", text: categoryLabel, tree: true, sort: "given", options: scheduleCategoryOptions },
  status: { key: "scstatus", label: "Status", text: statusLabel },
};

function filtersOn(ctx, filters = selection) {
  return Boolean(filters.q.trim()) || Object.keys(BOXES).some((k) => filters[k]) || districtFilterOn(ctx);
}

function clearFilters(ctx) {
  ctx.clearDistrictFilter?.();
  change(ctx, { q: "", ...Object.fromEntries(Object.keys(BOXES).map((k) => [k, ""])) });
}

function ready(ctx) {
  return Promise.all([loadSchedules(ctx), districtFilterOn(ctx) && ctx.ensureDistricts ? ctx.ensureDistricts() : null]);
}

// A box counts rows the table would list under the other filters.
function boxSpec(ctx, k, agency) {
  const b = BOXES[k];
  const field = FILTER_FIELDS[k];
  return {
    key: b.key,
    label: b.label,
    many: b.many,
    placeholder: b.placeholder,
    hint: b.hint,
    text: b.text,
    tree: b.tree,
    sort: b.sort,
    get: () => selection[k],
    apply: (raw) => change(ctx, { [k]: raw }),
    options: () => ready(ctx).then(() => {
      if (data.absent) return [];
      const rows = listed(ctx, { agency, skip: k });
      return b.options ? b.options(rows) : ctx.facetOptions(rows, (r) => r[field], b.text);
    }),
  };
}

// The shared Assembly and Senate boxes, counting the rows the tab's own
// filters leave. app.js applies them; the table starts again on page 1.
function districtBoxSpecs(ctx) {
  if (!ctx.districtSpecs) return [];
  return ctx.districtSpecs(() => (data && !data.absent ? filterSchedules(data.built.rows, selection) : []), agencyOf).map((spec) => {
    const s = Object.create(spec);
    s.options = () => loadSchedules(ctx).then(() => spec.options());
    s.apply = (raw) => {
      selection.page = 1;
      ctx.onSelect?.({ ...selection });
      spec.apply(raw);
    };
    return s;
  });
}

function filterTags(ctx) {
  if (!ctx.filterTag) return [];
  const tags = [];
  if (selection.q) tags.push(ctx.filterTag(`“${selection.q}”`, () => change(ctx, { q: "" })));
  for (const k of Object.keys(BOXES)) {
    if (!selection[k]) continue;
    const spec = boxSpec(ctx, k);
    tags.push(ctx.filterTag(`${spec.label}: ${ctx.boxSummary(spec, selection[k])}`, () => spec.apply("")));
  }
  return [...tags, ...(ctx.districtTags?.() || [])];
}

function filterWords(filters) {
  const out = [];
  if (filters.q) out.push({ label: "Search", value: `“${filters.q}”` });
  for (const [k, b] of Object.entries(BOXES)) {
    if (filters[k]) out.push({ label: b.label, value: splitChoice(filters[k]).map(b.text).join(" or ") });
  }
  return out;
}

function filtersToggle() {
  const b = el("button", {
    class: "btn filters-toggle", type: "button", "aria-expanded": String(filtersOpen), "aria-controls": "sched-filters", text: "Filters",
    onclick: () => {
      filtersOpen = !filtersOpen;
      b.closest?.(".toolbar")?.classList.toggle("open", filtersOpen);
      b.setAttribute("aria-expanded", String(filtersOpen));
    },
  });
  return b;
}

function rejectedNote(rejected) {
  if (!rejected.length) return null;
  return el("details", { class: "schedules-rejected" },
    el("summary", { text: `${count(rejected.length, "row", "rows")} set aside: they fail the schedule contract` }),
    el("ul", {}, rejected.map((x) => el("li", {}, el("code", { text: x.id || "(no id)" }), ` ${x.problems.join("; ")}`))));
}

// Regional coverage is a separate directory, never additional city rate rows.
function regionalDirectory(ctx, agency = "") {
  const rows = data.regional.filter(r => !agency || r.schedules.includes(agency)
    || agency === r.jurisdiction.replace(/^(.+) (city|town)$/, (_, n, type) =>
      (type === "town" ? "Town of " : "City of ") + n)
    || agency === r.jurisdiction.replace(/^(.+) County$/, "County of $1"));
  if (!rows.length) return null;
  rows.sort((x, y) => x.jurisdiction.localeCompare(y.jurisdiction) || x.agency.localeCompare(y.agency));
  const sourceLink = (url, text) => /^https:\/\//.test(url)
    ? el("a", { href: url, target: "_blank", rel: "noopener", text }) : null;
  return el("details", { class: "regional-directory" },
    el("summary", { text: "Regional fee schedules by jurisdiction (" + new Set(rows.map(r => r.jurisdiction)).size + ")" }),
    el("p", { class: "note", text: "These are regional programs. A local government may collect money for another agency. Check the parcel and exemptions before applying a rate. This directory is independent of the rate filters." }),
    el("div", { class: "table-scroll" }, el("table", { class: "grid" },
      el("thead", {}, el("tr", {}, ["Jurisdiction", "Regional agency", "Schedule publisher", "Applicability", "Evidence"].map(text => el("th", { text })))),
      el("tbody", {}, rows.map(r => el("tr", {},
        el("th", { scope: "row", text: r.jurisdiction }),
        el("td", { text: r.agency }),
        el("td", {}, r.schedules.map(name => el("div", {}, agencyLink(name, ctx)))),
        el("td", { text: r.scope }),
        el("td", {}, sourceLink(r.rate_source, "Rate schedule"), " ",
          r.area_evidence !== r.rate_source ? sourceLink(r.area_evidence, "Service area") : null,
          " ", sourceLink(r.supporting_evidence, "Details"))))))));
}

function agencyLink(name, ctx) {
  return el("a", {
    href: ctx.agencyHref ? ctx.agencyHref(name) : "#",
    text: name,
    onclick: (ev) => {
      ev.preventDefault();
      change(ctx, { agency: name }, { top: true });
    },
  });
}

// A sortable header; spec adds the ▾ of that column's filter box.
function sortTh(label, col, ctx, cls = "", spec = null) {
  const active = selection.sort === col;
  return el("th", {
    class: `sortable ${cls} ${active ? `sort-${selection.dir}` : ""}`,
    scope: "col",
    "aria-sort": active ? (selection.dir === "asc" ? "ascending" : "descending") : "none",
  }, el("span", { class: "col-head" },
    el("button", {
      type: "button", class: "th-btn",
      onclick: () => change(ctx, active
        ? { dir: selection.dir === "asc" ? "desc" : "asc" }
        : { sort: col, dir: col === "rate" || col === "date" ? "desc" : "asc" }),
    }, el("span", { class: "col-label", text: label })),
    spec && ctx.colFilterButton ? ctx.colFilterButton(spec) : null));
}

function rateCell(r) {
  return el("td", { class: r.rate ? "num" : "num sched-unpriced", text: displayRate(r), title: r.rate ? null : "No amount printed in this cell" });
}

function evidenceCell(r, ctx) {
  // A schedule's document may already be published under another source id:
  // the same file (by SHA-256) opens in our panel either way.
  const bySha = ctx.sourceIdBySha && ctx.sourceIdBySha.get(r.source_sha256);
  const ev = evidenceFor(bySha && !(ctx.sourceById && ctx.sourceById.has(r.source_id)) ? { ...r, source_id: bySha } : r,
    (id) => Boolean(ctx.sourceById && ctx.sourceById.has(id)));
  const off = ctx.officialUrl(ev.url, ev.page);
  return el("td", { class: "col-evidence" }, el("span", { class: "ev-links" },
    ev.sourceId ? el("button", {
      class: "pdf-btn", type: "button", text: ev.page ? `p.${ev.page}` : "Open",
      title: ev.page ? `Open the document at page ${ev.page}` : "Open the document",
      onclick: () => ctx.openDoc(ev.sourceId, ev.page),
    }) : null,
    off ? el("a", {
      class: "pdf-btn ext", href: off, target: "_blank", rel: "noopener",
      title: ev.page ? `Official source, page ${ev.page}` : "Official source", "aria-label": "Official source",
      text: ev.sourceId || !ev.page ? "↗" : `p.${ev.page} ↗`,
    }) : null));
}

function landUseText(r) {
  return r.land_use_as_printed || landUseLabel(r.land_use_class);
}

// The printed text behind a row: the row itself, the unit note, footnotes and authority.
function scheduleDate(r, printed = false) {
  const start = (printed && r.date_as_printed) || r.effective_date || r.date_as_printed || "";
  return r.end_date ? [start, "through", r.end_date].filter(Boolean).join(" ") : start;
}

function printedCell(r) {
  const parts = [
    ["Row", r.row_as_printed],
    ["Calculation", r.methodology_formula],
    ["Table", r.table_as_printed],
    ["Unit note", r.unit_note_as_printed],
    ...footnoteParts(r.footnote_as_printed).map((f) => ["Footnote", f]),
    ["Date", r.date_as_printed],
    ["Ends", r.end_date],
    ["Tier", r.tier_or_band],
    ["Exemptions and credits", r.exemptions_credits],
    ["Adopted by", r.adopting_instrument],
    ["Local authority", r.local_authority],
    ["Statute", r.statutory_authority ? `${r.statutory_authority} (p.${r.authority_page})` : ""],
    ["Fund", r.fund],
    ["Printed page", r.printed_page],
  ].filter(([, v]) => v);
  return el("td", { class: "sched-printed" },
    el("details", {},
      el("summary", { text: "Text" }),
      el("dl", {}, parts.map(([k, v]) => [el("dt", { text: k }), el("dd", { text: v })]))));
}

// ------------------------------------------------------------ statewide

function fillStatewide(view, ctx) {
  const list = sortSchedules(listed(ctx), { col: selection.sort, dir: selection.dir });
  const includedIds = filtersOn(ctx) ? scheduleIds(list) : undefined;
  const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
  if (selection.page > pages) selection.page = pages;
  const start = (selection.page - 1) * PAGE_SIZE;
  const pageRows = list.slice(start, start + PAGE_SIZE);
  const agencies = new Set(list.map((r) => r.agency)).size;
  const boxes = ctx.filterBoxButton ? Object.keys(BOXES).map((k) => ctx.filterBoxButton(boxSpec(ctx, k))) : [];
  const col = (k) => (ctx.colFilterButton ? boxSpec(ctx, k) : null);

  const search = el("input", {
    id: "sched-q", type: "search", value: selection.q, placeholder: "Agency, program, land use", autocomplete: "off", spellcheck: "false",
    oninput: (e) => {
      clearTimeout(searchTimer);
      const v = e.target.value;
      searchTimer = setTimeout(() => {
        change(ctx, { q: v });
        const box = document.getElementById("sched-q");
        if (box) {
          box.focus();
          box.setSelectionRange?.(v.length, v.length);
        }
      }, 140);
    },
  });

  const body = el("tbody");
  for (const r of pageRows) {
    body.append(el("tr", {},
      el("td", {}, agencyLink(r.agency, ctx)),
      el("td", { text: r.fee_program }),
      el("td", { text: categoryLabel(scheduleCategory(r)) }),
      el("td", {}, landUseText(r), r.applicability_conditions ? el("div", { class: "muted sched-cond", text: conditionParts(r.applicability_conditions).join("; ") }) : null),
      rateCell(r),
      el("td", { text: r.unit_as_printed }),
      el("td", { text: basisLabel(r.basis) }),
      el("td", { text: statusLabel(r.rate_status) }),
      el("td", { class: "num", text: scheduleDate(r) }),
      printedCell(r),
      evidenceCell(r, ctx)));
  }
  if (!pageRows.length) body.append(el("tr", { class: "empty-row" }, el("td", { colspan: 11, text: "No rate matches these filters." })));

  append(view,
    selection.agency ? el("p", { class: "muted", text: `No agency named ${selection.agency} has fee schedules.` }) : null,
    el("div", { class: `toolbar schedules-toolbar${filtersOpen ? " open" : ""}` },
      chip("Search", search),
      boxes.length ? filtersToggle() : null,
      el("span", { class: "filters-more", id: "sched-filters" },
        boxes,
        ctx.filterBoxButton ? districtBoxSpecs(ctx).map((spec) => ctx.filterBoxButton(spec)) : null),
      el("button", {
        class: "btn", type: "button", text: "Clear",
        onclick: () => clearFilters(ctx),
      })),
    districtFilterOn(ctx) ? el("p", { class: "district-callout", text: `${ctx.districtCaveat?.() || ""} A rate shows under every district its agency touches.`.trim() }) : null,
    el("div", { class: "result-bar" },
      el("span", { class: "count" }, el("strong", { text: fmtInt(list.length) }), ` ${list.length === 1 ? "row" : "rows"} · ${count(agencies, "agency", "agencies")}`),
      el("span", { class: "active-filters" }, filterTags(ctx)),
      ctx.districtNote?.() || null),
    scheduleCoverageBox(ctx),
    regionalDirectory(ctx),
    examplesTable(ctx, includedIds),
    el("h3", { class: "sched-all-fees", text: includedIds ? "Matching printed rates" : "Every printed rate" }),
    el("p", {},
      "A schedule may include charges collected for a different agency. Check the program and conditions before attributing a rate. Each row is a printed cell from ",
      el("code", { text: SCHEDULES_PATH }),
      ". Check each rate’s dates and status. Historical, proposed and maximum rates appear alongside adopted and reported fees. A cell that prints no amount (N/A, or a footnote marker) shows what is printed and has no rate. Select an agency's name for its schedule and example homes."),
    rejectedNote(data.rejected),
    el("div", { class: "table-scroll" },
      el("table", { class: "grid schedules-grid" },
        el("thead", {}, el("tr", {},
          sortTh("Agency", "agency", ctx, "", col("agencies")),
          sortTh("Program", "program", ctx),
          sortTh("Category", "category", ctx, "", col("category")),
          sortTh("Applies to", "land", ctx),
          sortTh("Rate", "rate", ctx, "num"),
          el("th", { scope: "col", text: "Unit" }),
          sortTh("Basis", "basis", ctx, "", col("basis")),
          sortTh("Status", "status", ctx, "", col("status")),
          sortTh("Dates", "date", ctx, "num"),
          el("th", { scope: "col", text: "Printed" }),
          el("th", { scope: "col", class: "col-evidence", text: "Evidence" }))),
        body)),
    pages > 1 ? el("div", { class: "pager" },
      el("button", { class: "btn", type: "button", text: "Prev", disabled: selection.page <= 1, onclick: () => change(ctx, { page: selection.page - 1 }, { top: true }) }),
      el("span", { class: "muted", text: `page ${selection.page} of ${pages}` }),
      el("button", { class: "btn", type: "button", text: "Next", disabled: selection.page >= pages, onclick: () => change(ctx, { page: selection.page + 1 }, { top: true }) })) : null);
}

// ------------------------------------------------------------ downloads

// The rows of one agency's schedule when it is open and page is true, else
// the statewide table's under its filters, every page, in its order. Rates
// stay as printed. The Download menu and the report call it with a ctx built
// like renderSchedules's, so the tab need not be open. Before the release
// carries the file, the export is empty and says so.
export async function exportSchedules(ctx, { page = true } = {}) {
  const filters = ctx.selection ? readSelection(ctx.selection) : { ...selection };
  await loadSchedules(ctx);
  if (data.absent) return { label: "Schedules", base: "schedules", rows: [], columns: [], csv: [], filters: [], intro: NOT_PUBLISHED, empty: NOT_PUBLISHED };
  const one = page && filters.agency ? data.built.byName.get(filters.agency) : null;
  if (districtFilterOn(ctx) && ctx.ensureDistricts) await ctx.ensureDistricts();
  const rows = one ? agencySchedule(one, ctx, filters).purposes.flatMap((g) => g.programs.flatMap((p) => p.rows))
    : sortSchedules(listed(ctx, { filters }), { col: filters.sort, dir: filters.dir });
  const pageUrl = (name) => (ctx.siteHref ? ctx.siteHref({ view: "schedules", scagency: name }) : "");
  const official = (r) => ctx.officialUrl(r.official_source_url, Number(r.physical_pdf_page) || null);
  return {
    label: one ? one.name : "Schedules",
    base: one ? `${one.name} schedules` : "schedules",
    subtitle: one ? one.name : "",
    rows,
    filters: [...(one ? [{ label: "Agency", value: one.name }] : []), ...filterWords(filters)],
    agency: agencyOf,
    intro: "One row for each printed rate cell, as the agency's schedule prints it.",
    note: "Rates are as printed. Subtotal checks are separate from individual rates. A cell that prints no amount has no rate.",
    columns: [
      { key: "agency", label: "Agency", kind: "link", value: (r) => (ctx.siteLink ? ctx.siteLink(r.agency, { view: "schedules", scagency: r.agency }) : r.agency) },
      { key: "county", label: "County", value: (r) => r.county },
      { key: "program", label: "Program", value: (r) => r.fee_program },
      { key: "type", label: "Fee type", value: (r) => feeTypeLabel(r.normalized_fee_type) },
      { key: "purpose", label: "Purpose", value: (r) => purposeLabel(r.purpose_category) },
      { key: "category", label: "Category", value: (r) => categoryLabel(scheduleCategory(r)) },
      { key: "land", label: "Land use", value: landUseText },
      { key: "calculation", label: "Calculation", value: (r) => r.methodology_formula || "" },
      { key: "conditions", label: "Conditions", value: (r) => conditionParts(r.applicability_conditions).join("; ") },
      { key: "rate", label: "Rate as printed", value: (r) => r.rate_as_printed },
      { key: "unit", label: "Unit", value: (r) => r.unit_as_printed },
      { key: "basis", label: "Basis", value: (r) => basisLabel(r.basis) },
      { key: "status", label: "Status", value: (r) => statusLabel(r.rate_status) },
      { key: "effective", label: "Effective", value: (r) => r.effective_date },
      { key: "end_date", label: "Ends", value: (r) => r.end_date },
      { key: "date_as_printed", label: "Date as printed", value: (r) => r.date_as_printed },
      { key: "official", label: "Publisher's copy", kind: "link", value: (r) => { const href = official(r); return href ? { text: r.physical_pdf_page ? `p.${r.physical_pdf_page}` : "document", href } : ""; } },
    ],
    csv: [
      ...SCHEDULE_COLUMNS.map((k) => ({ key: k, value: (r) => (k === "official_source_url" ? ctx.officialUrl(r[k]) || "" : r[k]) })),
      { key: "fee_type_label", value: (r) => feeTypeLabel(r.normalized_fee_type) },
      { key: "purpose_label", value: (r) => purposeLabel(r.purpose_category) },
      { key: "basis_label", value: (r) => basisLabel(r.basis) },
      { key: "rate_status_label", value: (r) => statusLabel(r.rate_status) },
      { key: "land_use_label", value: (r) => landUseLabel(r.land_use_class) },
      { key: "fee_category", value: scheduleCategory },
      { key: "fee_category_label", value: (r) => categoryLabel(scheduleCategory(r)) },
      { key: "page_url", value: (r) => pageUrl(r.agency) },
    ],
  };
}

// ------------------------------------------------------------ one agency

function agencySchedule(agency, ctx, filters = selection) {
  const byCategory = filters.sort === "category";
  if (!byCategory && !filtersOn(ctx, filters)) return agency;
  const rows = listed(ctx, { agency, filters });
  const purposes = groupByPurpose(rows, { byCategory, dir: byCategory ? filters.dir : "asc" });
  return { ...agency, rows, purposes, sources: new Set(rows.map((r) => r.source_sha256)) };
}

function subtotalTable(rows, ctx) {
  const checks = scheduleSubtotals(rows);
  if (!checks.length) return null;
  const differing = checks.filter(x => x.result !== "Exact").length;
  const dollars = s => Number(s).toLocaleString("en-US", {style: "currency", currency: "USD", minimumFractionDigits: (s.split(".")[1] || "").length, maximumFractionDigits: (s.split(".")[1] || "").length});
  return el("details", { class: "sched-checks" },
    el("summary", { text: `Compare ${checks.length} printed subtotals · ${differing} differences` }),
    el("p", { text: "Calculated sums use the printed components for the same area, land use and unit. Difference is calculated minus printed. Rounding is possible when rounding each component and the total separately to the displayed precision could explain the difference. The underlying precision is unknown. Separate fees and alternatives are excluded." }),
    el("div", { class: "table-scroll" }, el("table", { class: "grid" },
      el("thead", {}, el("tr", {}, ["Schedule and land use", "Unit", "Components", "Calculated", "Printed", "Difference", "Check", "Source"].map(text => el("th", {scope: "col", text})))),
      el("tbody", {}, checks.map(c => el("tr", {},
        el("td", { text: c.row.subtotal_label }), el("td", { text: c.row.unit_as_printed }),
        ...[String(c.components), dollars(c.calculated), dollars(c.printed), dollars(c.difference)].map(text => el("td", {class: "num", text})),
        el("td", { text: c.result }), evidenceCell(c.row, ctx)))))));
}

function fillAgency(view, agency, ctx) {
  const a = agencySchedule(agency, ctx);
  const filtered = filtersOn(ctx);
  const grouped = selection.sort === "category";
  const meta = [entityTypeLabel(a.entityType), a.county ? `${a.county} County` : "", count(a.sources.size, "document", "documents"), count(a.rows.length, "row", "rows")]
    .filter(Boolean).join(" · ");
  append(view,
    el("div", { class: "schedules-head" },
      el("a", { class: "back", href: ctx.agencyHref ? ctx.agencyHref("") : "#", text: "← All agencies", onclick: (ev) => { ev.preventDefault(); change(ctx, { agency: "" }, { top: true }); } }),
      el("h2", { text: a.name }),
      el("p", { class: "muted", text: meta })),
    el("div", { class: "toolbar" },
      ctx.filterBoxButton?.(boxSpec(ctx, "category", agency)),
      el("button", { class: "btn", type: "button", text: "Group by category", "aria-pressed": String(grouped),
        onclick: () => change(ctx, { sort: grouped ? "agency" : "category", dir: "asc" }) }),
      filtered ? el("button", { class: "btn", type: "button", text: "Clear", onclick: () => clearFilters(ctx) }) : null),
    filtered ? el("div", { class: "active-filters" }, filterTags(ctx)) : null,
    el("p", { class: "note", text: "Rate status · " + [...new Set(a.rows.map(r => statusLabel(r.rate_status)))].join(" · ") +
      (a.rows.some(r => r.rate_status === "proposed" || r.rate_status === "maximum_justified") ? ". Proposed and maximum rates do not establish the amount charged." : "") }),
    regionalDirectory(ctx, a.name),
    scheduleFacts(a),
    subtotalTable(a.rows, ctx),
    examplesBlock(a, ctx, filtered),
    el("h3", { class: "sched-all-fees", text: filtered ? `Matching ${a.name} fees` : `All ${a.name} fees` }),
    a.rows.length ? feeGrid(a, ctx) : el("p", { class: "muted", text: "No rate matches these filters." }),
    a.rows.length ? el("details", { class: "sched-printed-all" },
      el("summary", { text: `${filtered ? "Matching printed cells" : "Every printed cell"}, with the text as printed (${fmtInt(a.rows.length)})` }),
      a.purposes.map((g) => el("section", { class: "stats-block" },
        el("h3", { class: "section-label", text: g.label }),
        g.programs.map((p) => programBlock(p, ctx))))) : null);
}

// ------------------------------------------------------------ fee grid

// One jurisdiction's whole schedule as a grid: each fee down the side, each
// land use across the top, the printed amount where they meet. A cell with
// several printed amounts (tiers, areas, meter sizes) lists them.
const GRID_SHOWN = 4;
function feeGrid(a, ctx) {
  const order = new Map(LAND_USES.map(([k], i) => [k, i]));
  const classes = [...new Set(a.rows.map((r) => r.land_use_class || "unknown"))]
    .sort((x, y) => (order.get(x) ?? 99) - (order.get(y) ?? 99));
  const head = el("tr", {},
    el("th", { scope: "col", text: "Fee" }),
    classes.map((c) => el("th", { scope: "col", text: c === "unknown" ? "Other" : landUseLabel(c) })),
    el("th", { scope: "col", class: "col-evidence", text: "Page" }));
  const body = el("tbody");
  for (const g of a.purposes) {
    body.append(el("tr", { class: "sched-grid-group" }, el("th", { scope: "rowgroup", colspan: classes.length + 2, text: g.label })));
    for (const p of g.programs) {
      const pages = new Map();
      for (const r of p.rows) if (!pages.has(r.physical_pdf_page)) pages.set(r.physical_pdf_page, r);
      body.append(el("tr", {},
        el("th", { scope: "row", class: "sched-grid-fee" }, p.program, el("div", { class: "muted sched-how", text: feeTypeLabel(p.feeType) })),
        classes.map((c) => gridCell(p.rows.filter((r) => (r.land_use_class || "unknown") === c), c)),
        el("td", { class: "col-evidence" }, [...pages.values()].map((r) => pageLink(r, ctx)))));
    }
  }
  return el("div", { class: "table-scroll" }, el("table", { class: "grid sched-grid" }, el("thead", {}, head), body));
}

function scheduleUnit(r) {
  if (r.basis === "land_value_per_acre" || r.basis === "multiplier_of_valuation" || acreageRate(r)) return basisLabel(r.basis);
  return r.unit_as_printed || basisLabel(r.basis);
}

function gridCell(rows, cls) {
  if (!rows.length) return el("td", { class: "sched-grid-empty", text: "–" });
  const labels = cellLabels(rows, cls);
  const showStatus = new Set(rows.map(r => r.rate_status)).size > 1 ||
    rows.some(r => r.rate_status === "proposed" || r.rate_status === "maximum_justified");
  const entry = (r, i) => el("div", { class: "sched-grid-entry" },
    showStatus ? el("span", {class:"sched-grid-label", text:statusLabel(r.rate_status)}) : null,
    labels[i] ? el("span", { class: "sched-grid-label", text: labels[i] }) : null,
    el("span", { class: r.rate ? "sched-grid-amount" : "sched-grid-amount sched-unpriced", text: displayRate(r).trim() || "—" }),
    el("span", { class: "muted sched-grid-unit", text: ` ${scheduleUnit(r)}` }));
  if (rows.length <= GRID_SHOWN) return el("td", {}, rows.map(entry));
  // Many amounts (meter sizes, tiers): the range for each unit charged, with
  // every amount behind it. Amounts in different units are never ranged together.

  const byUnit = new Map();
  for (const r of rows) {
    if (!r.rate) continue;
    const u = scheduleUnit(r);
    const k = [r.rate_status, r.date_as_printed, r.end_date, r.basis, percentRate(r)].join("|") + "|" + u.toLowerCase().replace(/[\s.]/g, "");
    const g = byUnit.get(k) || { pct: percentRate(r), plain: acreageRate(r) || r.basis === "multiplier_of_valuation", u: [u, statusLabel(r.rate_status), scheduleDate(r)].filter(Boolean).join(" · "), v: [] };
    g.v.push(Number(r.rate));
    byUnit.set(k, g);
  }
  const ranges = [...byUnit.values()].map(({ u, v, pct, plain }) => {
    const fmt = (n) => {
      const amount = n.toLocaleString("en-US", { maximumFractionDigits: 10 });
      return plain ? amount : pct ? amount + "%" : "$" + amount;
    };
    const lo = Math.min(...v);
    const hi = Math.max(...v);
    return el("div", { class: "sched-grid-entry" },
      el("span", { class: "sched-grid-amount", text: lo === hi ? fmt(lo) : `${fmt(lo)} – ${fmt(hi)}` }),
      el("span", { class: "muted sched-grid-unit", text: ` ${u}` }));
  });
  return el("td", {},
    ranges.length ? ranges : el("div", { class: "sched-unpriced", text: [...new Set(rows.map((r) => r.rate_as_printed.trim()).filter(Boolean))].join(", ") || "No amount printed" }),
    el("details", {}, el("summary", { text: `all ${rows.length} rates` }), rows.map(entry)));
}

// What tells the printed amounts in one cell apart: the land use as printed
// (when it says more than the column) and the tier or area, less the words
// every amount in the cell shares.
function cellLabels(rows, cls) {
  const raw = rows.map((r) => entryLabel(r, cls));
  if (rows.length < 2) return raw;
  const parts = raw.map((t) => t.split(/,\s*/));
  let shared = 0;
  while (parts.every((p) => p.length > shared + 1 && p[shared] === parts[0][shared])) shared += 1;
  return parts.map((p) => p.slice(shared).join(", "));
}

// What tells one printed amount in a cell from the others: the land use as
// printed when it says more than the column, and the tier or area.
function entryLabel(r, cls) {
  const lu = (r.land_use_as_printed || "").trim();
  const parts = [];
  if (lu && !squashed(lu).startsWith(squashed(landUseLabel(cls)))) parts.push(lu);
  if (r.tier_or_band && r.tier_or_band !== "citywide" && r.tier_or_band !== "unincorporated") parts.push(r.tier_or_band);
  return parts.join(", ");
}

function programBlock(p, ctx) {
  const body = el("tbody");
  for (const r of p.rows) {
    const cond = conditionParts(r.applicability_conditions).join("; ");
    body.append(el("tr", {},
      el("td", {}, landUseText(r), cond ? el("div", { class: "muted sched-cond", text: cond }) : null),
      rateCell(r),
      el("td", { text: scheduleUnit(r) }),
      el("td", { text: scheduleDate(r, true) }),
      el("td", { text: statusLabel(r.rate_status) }),
      printedCell(r),
      evidenceCell(r, ctx)));
  }
  return el("div", { class: "schedules-program" },
    el("h4", {}, p.program, el("span", { class: "muted schedules-type", text: ` ${feeTypeLabel(p.feeType)}` })),
    p.table ? el("p", { class: "muted schedules-table-name", text: p.table }) : null,
    el("div", { class: "table-scroll" },
      el("table", { class: "grid schedules-grid" },
        el("thead", {}, el("tr", {},
          el("th", { scope: "col", text: "Applies to" }),
          el("th", { scope: "col", class: "num", text: "Amount" }),
          el("th", { scope: "col", text: "Per" }),
          el("th", { scope: "col", text: "Dates" }),
          el("th", { scope: "col", text: "Status" }),
          el("th", { scope: "col", text: "Printed" }),
          el("th", { scope: "col", class: "col-evidence", text: "Page" }))),
        body)));
}

// ------------------------------------------------------------ examples

const scheduleIds = (rows) => new Set(rows.map((r) => r.schedule_row_id));

// The three example homes for one agency: the total, then each fee and how
// it was applied, then what the total leaves out.
function examplesBlock(a, ctx, filtered) {
  const ex = data.examples?.get(a.name);
  if (!ex || !ex.size) return null;
  const byId = new Map(a.rows.map((r) => [r.schedule_row_id, r]));
  const includedIds = filtered ? scheduleIds(a.rows) : undefined;
  const school = isSchoolDistrict(a.entityType);
  const cards = EXAMPLES.map((e) => exampleCard(e, filterExample(ex.get(e.id), includedIds), byId, ctx, school, filtered));
  if (filtered && !cards.some(Boolean)) return null;
  return el("section", { class: "stats-block sched-examples" },
    el("h3", { text: school ? "What a new home pays this school district" : "What a new home pays here" }),
    el("p", { class: "muted sched-ex-intro", text: school
      ? "Three example homes, the same in every jurisdiction: market rate, no credits or exemptions. Amounts are per home and are this district's school facilities fee; the city or county's own development fees are charged separately."
      : "Three example homes, the same in every jurisdiction: market rate, on an existing serviced lot, no credits or exemptions, lowest location tier. Amounts are per home." }),
    el("div", { class: "sched-ex-cards" }, cards));
}

function exampleCard(e, x, byId, ctx, schoolDistrict, filtered) {
  if (!x || x.total == null) return null;
  // The statewide estimate is not a schedule row. It stays on the default
  // view, but cannot be part of a subtotal from selected rows.
  const school = schoolDistrict || filtered ? null : schoolFee(e);
  const lines = el("tbody");
  for (const l of x.lines) {
    const r = byId.get(l.rowId);
    lines.append(el("tr", {},
      el("td", {}, l.program, el("div", { class: "muted sched-how", text: [l.inputs, cleanNote(l.note)].filter(Boolean).join(" · ") })),
      el("td", { class: l.amount == null ? "num muted" : "num", text: l.amount != null ? money(l.amount) : l.how === "rate presently unknown" ? "Rate presently unknown" : "Not computed" }),
      r ? evidenceCell(r, ctx) : el("td", {})));
  }
  return el("article", { class: "sched-ex-card" },
    el("h4", { text: e.label }),
    el("p", { class: "muted sched-ex-spec", text: e.spec }),
    el("div", { class: "sched-ex-total" },
      el("span", { class: "sched-ex-amount", text: money(x.total) }),
      el("span", { class: "sched-ex-of", text: (filtered ? " in selected fees" : schoolDistrict ? " in school fees" : " in local fees") + (x.complete ? "" : " (some not included)") })),
    school == null ? null : el("p", { class: "sched-ex-school" }, `+ about ${money(school)} school fees`,
      el("span", { class: "muted", text: ` (state maximum $${SCHOOL_RATE.toFixed(2)}/sq ft, charged by the school district)` })),
    school == null ? null : el("p", { class: "sched-ex-all" }, "Total with school fees: ", el("b", { text: money(x.total + school) })),
    x.scenario ? el("p", { class: "muted sched-ex-scen", text: x.scenario }) : null,
    el("table", { class: "grid sched-ex-lines" },
      el("thead", {}, el("tr", {},
        el("th", { scope: "col", text: "Fee" }),
        el("th", { scope: "col", class: "num", text: "Amount" }),
        el("th", { scope: "col", class: "col-evidence", text: "Page" }))),
      lines),
    x.notIncluded.length ? el("div", { class: "sched-ex-missing" },
      el("b", { text: "Not included" }),
      el("ul", {}, x.notIncluded.map((t) => el("li", { text: t })))) : null);
}

// One row per jurisdiction with the three example totals, above the rates.
// School districts get their own table: their totals are school fees, which
// add to a city or county's local fees, so the two never share a column.
function examplesTable(ctx, includedIds) {
  if (!data.examples?.size) return null;
  const typeOf = (name) => data.built?.byName.get(name)?.entityType || "";
  let all = [...data.examples].sort((p, q) => p[0].localeCompare(q[0]));
  if (includedIds) {
    all = all.map(([name, examples]) => [name, new Map([...examples].map(([id, example]) => [id, filterExample(example, includedIds)]))])
      .filter(([, examples]) => [...examples.values()].some((x) => x.total != null));
  }
  const local = all.filter(([name]) => !isSchoolDistrict(typeOf(name)));
  const schools = all.filter(([name]) => isSchoolDistrict(typeOf(name)));
  return [
    local.length ? summaryTable(local, ctx, "What a new home pays, by jurisdiction",
      includedIds ? "Selected local development fees per example home. * some fees not included."
        : "Local development fees per home for three example homes. Select a jurisdiction for all its fees and how each one applies. * some fees not included; school fees are separate.") : null,
    schools.length ? summaryTable(schools, ctx, "School fees per new home, by school district",
      includedIds ? "Selected school facilities fees per example home. * some fees not included."
        : "Each district's school facilities fee for the same three example homes. A home pays its city or county's local fees above plus its school district's fee. * some fees not included.") : null,
  ];
}

function summaryTable(list, ctx, title, intro) {
  const body = el("tbody");
  for (const [name, ex] of list) {
    body.append(el("tr", {},
      el("td", {}, agencyLink(name, ctx)),
      EXAMPLES.map((e) => {
        const x = ex.get(e.id);
        const has = x && x.total != null;
        return el("td", { class: "num" }, has ? money(x.total) : "",
          has && !x.complete ? el("span", { class: "sched-partial", title: "Some of this agency's fees are not included", text: " *" }) : null);
      })));
  }
  return el("section", { class: "stats-block sched-examples" },
    el("h3", { text: title }),
    el("p", { class: "muted sched-ex-intro", text: intro }),
    el("div", { class: "table-scroll" },
      el("table", { class: "grid sched-ex-summary" },
        el("thead", {}, el("tr", {},
          el("th", { scope: "col", text: "Jurisdiction" }),
          EXAMPLES.map((e) => el("th", { scope: "col", class: "num", title: e.spec, text: e.label })))),
        body)));
}

const isSchoolDistrict = (type) => /school_district$/.test(type || "");

// Assumption notes as written for readers: drop internal class codes.
function cleanNote(note) {
  return String(note || "").split("; ").filter((t) => !/\bresidential_[a-z_]+\b/.test(t)).join("; ");
}

// The facts a reader asks first about a schedule: when it took effect, what
// adopted it, the study behind it and how it keeps up with inflation. Each is
// the value most of the agency's rows carry; differing values are listed.
function scheduleFacts(a) {
  const values = (k) => {
    const n = new Map();
    for (const r of a.rows) if (r[k]) n.set(r[k], (n.get(r[k]) || 0) + 1);
    return [...n].sort((x, y) => y[1] - x[1]).map(([v]) => v);
  };
  const facts = [
    ["Schedule dates", values("date_as_printed").length === 1 ? values("date_as_printed") : ["See individual rows"]],
    ["Adopted by", values("adopting_instrument").slice(0, 2)],
    ["Nexus study", values("nexus_study").slice(0, 2)],
    ["Inflation update", values("indexing_rule").slice(0, 1)],
  ].filter(([, v]) => v.length);
  if (!facts.length) return null;
  return el("dl", { class: "sched-facts" },
    facts.map(([k, v]) => [el("dt", { text: k }), el("dd", { text: v.join("; ") })]));
}

const squashed = (t) => String(t || "").toLowerCase().replace(/[^a-z]/g, "");

// The page a fee is printed on: the document or official link when there is
// one, else the page number alone.
function pageLink(r, ctx) {
  const links = evidenceCell(r, ctx).children[0];
  if (links.children.length) return links;
  return el("span", { class: "muted", title: "Source link unavailable", text: r.physical_pdf_page ? `p.${r.physical_pdf_page}` : "" });
}

function scheduleCoverageBox(ctx) {
  if (!ctx.loadCoverage) return null;
  const box = el("section", { class: "stats-block sched-coverage", "aria-label": "Fee schedule coverage" });
  box.append(el("h3", { class: "section-label", text: "Fee schedule coverage" }));
  ctx.loadCoverage().then(d => {
    if (!box.isConnected) return;
    const today = new Intl.DateTimeFormat("sv-SE", {timeZone:"America/Los_Angeles"}).format(new Date());
    const {fy, records, extra} = scheduleCoverage(d.agencies, data.built.rows, today, data.confirmations);
    const label = y => y + "–" + String(y + 1).slice(-2);
    const groups = d.classes.map(c => [c.label, records.filter(a => a.cls === c.key)]);
    const table = (titles, body) => el("div", {class:"table-scroll"},
      el("table", {class:"grid cov-grid"}, el("thead", {}, el("tr", {},
        titles.map(text => el("th", {scope:"col", text})))), body));
    const rows = el("tbody");
    const group = el("select", {"aria-label":"Jurisdiction class"});
    const query = el("input", {type:"search", placeholder:"Jurisdiction or county", "aria-label":"Find a jurisdiction"});
    const filter = el("select", {"aria-label":"Schedule coverage status"},
      ["All statuses", "Current period", "Other dates or status", "No matched rates", "Agency statement", "Parkland formula only"].map((text,i) => el("option", {value:String(i), text})));
    const body = el("tbody");
    const total = el("span", {class:"muted", role:"status"});
    const more = el("button", {type:"button", class:"btn", text:"Show more", "aria-controls":"schedule-coverage-jurisdictions"});
    const all = el("button", {type:"button", class:"btn", text:"Show all", "aria-controls":"schedule-coverage-jurisdictions"});
    const years = Array.from({length:5}, (_,i) => fy - 4 + i);
    const listTable = table(["Jurisdiction", "County", "Documents", "Rates", "FY " + label(fy - 4) + " to " + label(fy), "Latest start", "Status"], body);
    listTable.id = "schedule-coverage-jurisdictions";
    listTable.tabIndex = 0;
    listTable.setAttribute("role", "region");
    listTable.setAttribute("aria-label", "Jurisdiction results");
    const actions = el("div", {class:"sched-cov-actions"}, more, all);
    const directory = el("details", {class:"cov-more"},
      el("summary", {text:"Coverage by jurisdiction"}),
      el("div", {class:"sched-cov-controls"}, group, query, filter, total),
      listTable, actions);
    let limit = 50;
    function draw() {
      const q = query.value.trim().toLowerCase();
      const status = a => a.dated ? 1 : a.rates ? 2 : a.parklandFactors ? 5 : 3;
      const list = groups[Number(group.value)][1].filter(a =>
        (!Number(filter.value) || status(a) === Number(filter.value) || (filter.value === "4" && a.scheduleStatements?.length)) &&
        [a.name,a.county,...a.publishers].some(s => s?.toLowerCase().includes(q)));
      const shown = Math.min(limit, list.length);
      total.textContent = list.length
        ? `Showing ${fmtInt(shown)} of ${count(list.length, "jurisdiction", "jurisdictions")}`
        : "No matching jurisdictions";
      actions.hidden = shown === list.length;
      all.hidden = list.length - shown <= 50;
      body.replaceChildren(...list.slice(0,shown).map(a => {
        const desc = a.dated ? "Current period" : a.rates ? "Other dates or status" : a.parklandFactors ? "Parkland formula only" : "No matched rates";
        return el("tr", {},
          el("th", {scope:"row"}, a.publishers.size ? [...a.publishers].map(n => el("div", {}, agencyLink(n, ctx))) : a.name),
          el("td", {text:a.county || "—"}),
          el("td", {class:"num", text:fmtInt(a.documents.size)}),
          el("td", {class:"num", text:fmtInt(a.rates)}),
          el("td", {}, el("span", {class:"cov-yrs"}, years.map(y => {
            const code = a.years.get(y);
            const title = "FY " + label(y) + " • " + (code === "p" ? "Dated rate" : code === "h" ? "Start only" : "No matched dates");
            return el("span", {class:"cov-yr " + (code || ""), role:"img", title, "aria-label":title});
          }))),
          el("td", {text:a.latest || "—"}), el("td", {}, desc,
            [...(a.confirmations?.values() || [])].map(c => el("div", {class:"schedule-listing"},
              el("a", {href:c.url, target:"_blank", rel:"noopener noreferrer",
                text:(!a.rates && a.confirmedParkland ? "Formula checked · " : c.dated_listing ? "Dated schedule · " : "Listed as current · ") + c.observed_date, title:c.heading + (c.notes ? " · " + c.notes : "")}))),
            (a.scheduleStatements || []).map(note => el("div", {},
              el("a", {href:note.url, target:"_blank", rel:"noopener noreferrer",
                text:note.label, title:note.detail + " Checked " + note.checked + "."})))));
      }));
    }
    function reset() { limit = 50; draw(); listTable.scrollTop = 0; }
    group.onchange = filter.onchange = query.oninput = reset;
    more.onclick = () => { limit += 50; draw(); if (actions.hidden) listTable.focus(); };
    all.onclick = () => { limit = Infinity; draw(); listTable.focus(); };
    directory.ontoggle = () => { if (directory.open) reset(); };
    function metric(n, total, kind, label) {
      const cell = ctx.barCell(n, total, kind, "jurisdictions");
      cell.dataset.heading = label;
      cell.querySelector(".cov-track").setAttribute("aria-label", label);
      return cell;
    }
    for (const [i,[name,list]] of groups.entries()) {
      const n = list.length;
      rows.append(el("tr", {}, el("th", {scope:"row"}, el("button", {
        class:"link-button", type:"button", text:name, onclick:() => {
          group.value = String(i); filter.value = "0"; query.value = ""; directory.open = true; reset(); query.focus();
        }})),
        el("td", {class:"num", text:fmtInt(n)}),
        metric(list.filter(a => a.rates).length, n, "harvested", "Rates on file"),
        metric(list.filter(a => a.dated).length, n, "processed", "FY " + label(fy))));
    }
    if (extra.length) groups.push(["Other schedule publishers", extra]);
    groups.forEach(([text],i) => group.append(el("option", {text, value:String(i)})));
    box.append(table(["Jurisdiction type", "Count", "Rates on file", "Current period · FY " + label(fy)], rows),
      el("p", {class:"muted"}, "Statewide, across all filters. One verified rate or published land value used in a fee formula counts. A parkland acreage requirement alone does not count as a fee rate. Charges for other agencies are excluded from the city’s count. Green marks an adopted rate documented for that period by a date range, an annual schedule or a dated list of current fees. Blue squares mark a start year with no end date. Gray means no matched dates. Coverage can be partial.",
        extra.length ? " " + fmtInt(extra.length) + " publishers without a unique roster match are listed separately." : ""),
      directory);
  }).catch(() => box.append(el("p", {class:"muted", text:"Schedule coverage could not load. The rate table is still available."})));
  return box;
}
