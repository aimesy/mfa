// Schedules tab: the fee rates each agency prints for new development, from
// data/fee-schedules.csv, loaded the first time the tab opens. Until the
// release carries that file the tab says so and shows nothing else. Every
// string reaches the page through el(), so through textContent or attributes.
// The statewide table filters through checkbox boxes (agencies, county, fee
// type, basis, purpose, category, status) and the shared district boxes; one agency's
// schedule opens from its name. URL parameters (app.js): sc plus each
// SELECTION_KEYS key; the SELECTION_PARTS keys take values joined by "|".

import { el } from "./dom.js";
import { publisherPage, publisherRowUrl } from "./source-figures.js";
import { fmtInt, fmtFy, landUseTree, landUseFilterLabel, entityTypeLabel, NONE, splitChoice } from "./model.js";
import { categoryLabel } from "./taxonomy.js";
import { documentDistrictAgency } from "./districts.js";
import {
  SCHEDULES_PATH, SCHEDULE_COLUMNS, SCHEDULE_DETAIL_COLUMNS, SCHEDULE_EXPORT_COLUMNS, NATIVE_SCHEDULE_SOURCES_PATH, nativeScheduleSources, nativeScheduleBinding, SCHEDULE_ENTITY_GROUPS, scheduleEntityClass, scheduleEntityMatches, scheduleComparisonKey, scheduleScopedComparisonKey, scheduleDisplayUnit, rateValue, scheduleLandUseTag, scheduleLandUseParam, scheduleYearEvidence, FEE_TYPES, BASES, PURPOSES, RATE_STATUSES, FILTER_FIELDS, LAND_USES,
  scheduleCoverage, scheduleCoverageStatus, loadScheduleConfirmations, programEvidenceCounts, scheduleSubtotals, acreageRate, percentRate, displayRate, parseSchedules, buildSchedules, filterSchedules, sortSchedules, groupByPurpose, evidenceFor,
  scheduleCategory, scheduleCategoryOptions, isScheduleCategory,
  conditionParts, footnoteParts, scheduleStats, feeTypeLabel, purposeLabel, basisLabel, statusLabel, landUseLabel,
} from "./schedules.js";
import { EXAMPLES_PATH, EXAMPLES, parseExamples, filterExample, money } from "./schedule-examples.js";
import { PROJECT_DEFAULTS, PROJECT_PARTS, projectPanel, priceDetails } from "./project-table.js";
import { priceProject, projectIssuer } from "./project-analysis.js";
import { usd } from "./project-graphic.js";
import { areaName, geography } from "./project-places.js";

export const NOT_PUBLISHED = "Fee schedules are not yet published.";
const PAGE_SIZE = 200;
// agency opens one agency's schedule; agencies filters the statewide table.
const DEFAULTS = {
  ...PROJECT_DEFAULTS,
  agency: "", entity: "", fy: "", scope: "", compare: "", roster: "", rsort: "", rdir: "", agencies: "", q: "", county: "", type: "", basis: "", purpose: "", category: "", status: "", sort: "agency", dir: "asc", page: 1,
};

let data = null;
let loadPromise = null;
const selection = { ...DEFAULTS };
let searchTimer = 0;
let host = null;
let rosterLimit = 50;
let rawOpen = false;
const examplesOpen = new Set();
let coverageSource = null;
const ROSTER_STATUS = new Map([
  ["", "All schedule statuses"], ["current", "Current rate evidence"], ["other", "Other adopted or reported rates"], ["recheck", "Previously confirmed; needs recheck"], ["currentness_unknown", "Currentness unavailable (rates recorded)"],
  ["study", "Proposals or study limits only"],
  ["absent", "No matched rates"], ["matches", "Matches rate filters"], ["statement", "Agency statement"], ["formula", "Method / formula evidence only"],
]);

// The selection keys a caller may set or read back (for the address bar).
export const SELECTION_KEYS = Object.keys(DEFAULTS);

// The keys that take several values joined by "|", with the test each part
// of a link must pass; an old link's single value is a list of one.
const inCodes = (list) => {
  const set = new Set(list.map(([k]) => k));
  return (v) => set.has(v);
};
export const SELECTION_PARTS = {
  ...PROJECT_PARTS,
  fy: (v) => v === NONE || /^\d{4}-\d{2}$/.test(v),
  scope: (v) => Boolean(scheduleLandUseParam(v)),
  entity: (v) => /^(?:municipal|school|special|other)(?::[^:|\x00-\x1f\x7f]{1,280})?$/.test(v),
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

// An unavailable optional file is different from an older release that
// simply does not publish it. Keep the raw rates, and retry just the failed
// optional directory instead of downloading the full schedule CSV again.
async function knownAbsent(ctx,path,err) {
  if (!/HTTP 404\b/.test(String(err?.message))) return false;
  // A manifest-listed file responding 404 is an outage, not absence.
  if (!ctx.releaseHasFile) return true;
  try { return (await ctx.releaseHasFile(path)) === false; } catch { return false; }
}
async function loadOptional(ctx,path,parse,empty) {
  try { return {value:parse(await ctx.fetchText(path)),status:"ready"}; }
  catch (err) { return {value:empty,status:await knownAbsent(ctx,path,err) ? "absent" : "unavailable"}; }
}
function verifiedExamples(text,byId) {
  const examples = parseExamples(text,{requireColumns:true});
  for (const [name,cases] of examples) {
    for (const [model,x] of cases) {
      if (x.lines.some(l=>l.amount!=null && (!byId.has(l.rowId) || byId.get(l.rowId).agency!==name ||
        !["reported","adopted"].includes(byId.get(l.rowId).rate_status)))) cases.delete(model);
    }
    if (!cases.size) examples.delete(name);
  }
  return examples;
}
function parseRegional(text) {
  const rows=JSON.parse(text);
  if (!Array.isArray(rows) || rows.some(r=>!r || typeof r.jurisdiction!=="string" || typeof r.agency!=="string" || !Array.isArray(r.schedules) || r.schedules.some(n=>typeof n!=="string")))
    throw Error("Malformed regional schedule directory");
  return rows;
}

function loadSchedules(ctx) {
  if (!loadPromise) {
    loadPromise = ctx.fetchText(SCHEDULES_PATH).then(async (text) => {
      const parsed = parseSchedules(text), rejected = parsed.rejected;
      const nativeSources = await Promise.resolve().then(() => ctx.verifiedSourceDirectory?.(NATIVE_SCHEDULE_SOURCES_PATH))
        .then(directory => nativeScheduleSources(directory?.[0])).catch(() => new Map());
      let nativeRowsWithheld = 0;
      const rows = parsed.rows.filter(row => {
        if (nativeScheduleBinding(row, nativeSources)) return true;
        nativeRowsWithheld++;
        rejected.push({id:row.schedule_row_id, problems:["native source index could not be verified against its release manifest or does not match the source cell"]});
        return false;
      });
      const geographic = typeof window !== "undefined" && ctx.ensureDistricts ?
        ctx.ensureDistricts().catch(()=>null) : null;
      const byId=new Map(rows.map(r=>[r.schedule_row_id,r]));
      // These directories can be absent in historical releases, but a
      // transient fetch or malformed response must not look like no evidence.
      const [exampleResult, regionalResult, confirmations, legislative, coverage] = await Promise.all([
        loadOptional(ctx, EXAMPLES_PATH, text => verifiedExamples(text,byId), new Map()),
        loadOptional(ctx, "data/regional-schedules.json", parseRegional, []),
        loadScheduleConfirmations(ctx.verifiedSourceDirectory), geographic,
        rosterSource(ctx).catch(()=>null),
      ]);
      data = { legislative,coverageRoster:coverage?.agencies || null,locations:new Map(),built:buildSchedules(rows),byId,rejected,examples:exampleResult.value,exampleStatus:exampleResult.status,nativeSources,nativeRowsWithheld,confirmations,regional:regionalResult.value,regionalStatus:regionalResult.status };
      return data;
    }, async (err) => {
      // Confirm a 404 means the release omits the file, not a known file outage.
      if (await knownAbsent(ctx,SCHEDULES_PATH,err)) {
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
    if (view.isConnected) view.replaceChildren(el("p", { class: "note", role:"status", text: `Failed to load fee schedules: ${err.message}` }),
      el("button",{type:"button",class:"btn",text:"Retry fee schedules",onclick:()=>{if (!ctx.isCurrent || ctx.isCurrent()) ctx.rerender();}}));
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
  if (!ROSTER_STATUS.has(state.roster)) state.roster = "";
  if (state.compare.length > 300) state.compare = "";
  return state;
}

// For tests: forget the loaded file and the selection.
export function resetSchedules() {
  clearTimeout(searchTimer);
  data = null;
  loadPromise = null;
  filtersOpen = false;
  rosterLimit = 50;
  rawOpen = false;
  examplesOpen.clear();
  coverageSource = null;
  Object.assign(selection, DEFAULTS);
}

function change(ctx, patch, { top = false } = {}) {
  if ("entity" in patch || "roster" in patch || "q" in patch) rosterLimit = 50;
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
  if (data.nativeRowsWithheld) view.append(el("p", {class:"note", role:"status"},
    el("span",{text:nativeWarning()+" "}),
    el("button",{type:"button",class:"btn",text:"Retry schedule sources",onclick:()=>{
      data = null; loadPromise = null; ctx.rerender();
    }})));
  if (data.exampleStatus === "unavailable") view.append(optionalEvidenceNote(ctx,"examples"));
  if (data.regionalStatus === "unavailable") view.append(optionalEvidenceNote(ctx,"regional"));
  if (data.confirmations === null) view.append(currentEvidenceNote(ctx));
  if (!data.coverageRoster && ctx.loadCoverage) view.append(rosterEvidenceNote(ctx));
  const agency = selection.agency ? data.built.byName.get(selection.agency) : null;
  if (agency) fillAgency(view, agency, ctx);
  else if (selection.agency) fillRosterOnly(view, selection.agency, ctx);
  else fillStatewide(view, ctx);
}

function nativeWarning() {
  return count(data.nativeRowsWithheld,"native rate row","native rate rows") +
    " withheld because the manifest-verified native source binding is unavailable or does not match. Other printed rows remain available.";
}

function optionalEvidenceNote(ctx,kind) {
  const isExamples=kind==="examples", label=isExamples?"sample projects":"regional fee schedules";
  const retry=el("button",{type:"button",class:"btn",text:"Retry "+label});
  retry.onclick=async()=>{
    if (retry.disabled) return;
    retry.disabled=true;
    const owner=data;
    const result=isExamples ? await loadOptional(ctx,EXAMPLES_PATH,text=>verifiedExamples(text,owner.byId),new Map()) :
      await loadOptional(ctx,"data/regional-schedules.json",parseRegional,[]);
    if (data!==owner) return;
    if (result.status==="unavailable") {
      retry.textContent=label+" still unavailable; retry";retry.disabled=false;return;
    }
    owner[kind]=result.value;
    owner[isExamples?"exampleStatus":"regionalStatus"]=result.status;
    if (isExamples) owner.priceSource=null;
    if (!ctx.isCurrent || ctx.isCurrent()) ctx.rerender();
  };
  return el("p",{class:"note",role:"status"},el("span",{text:
    (isExamples?"Sample project comparisons":"Regional fee schedules directory")+" could not be loaded. Printed rates remain available; unavailable evidence is not a zero fee. "}),retry);
}

function currentEvidenceNote(ctx) {
  const retry = el("button", {type:"button", class:"btn", text:"Retry current-rate evidence"});
  retry.onclick = async () => {
    if (retry.disabled) return;
    retry.disabled = true;
    const owner = data;
    const rows = await loadScheduleConfirmations(ctx.verifiedSourceDirectory);
    if (data !== owner) return;
    if (rows === null) {
      retry.textContent = "Current-rate evidence still unavailable; retry";
      retry.disabled = false;
      return;
    }
    owner.confirmations = rows;
    if (!ctx.isCurrent || ctx.isCurrent()) ctx.rerender();
  };
  return el("p", {class:"note", role:"status"}, el("span", {text:
    "Current-rate confirmation evidence could not be loaded or verified. Current counts are lower bounds; recorded rates without dated evidence are not classified as other. Printed rates remain available. "}), retry);
}

function rosterEvidenceNote(ctx) {
  const retry = el("button",{type:"button",class:"btn",text:"Retry jurisdiction roster"});
  retry.onclick = async () => {
    if (retry.disabled) return;
    retry.disabled = true;
    const owner = data;
    const coverage = await rosterSource(ctx).catch(()=>null);
    if (data !== owner) return;
    if (!coverage?.agencies) {
      retry.textContent = "Jurisdiction roster still unavailable; retry";
      retry.disabled = false;
    }
    // rosterSource stores recovered roster, clears cached project prices
    // and schedules a rerender only once, for the still-current view.
  };
  return el("p",{class:"note",role:"status"},
    el("span",{text:"Jurisdiction roster unavailable. Listing confirmations cannot establish current rates until the roster is loaded. "}),retry);
}

function chip(label, control) {
  return el("span", { class: "chip" }, el("label", { class: "chip-lbl", for: control.id, text: label }), control);
}

// ------------------------------------------------------------ filters

// The name districts.json knows an agency by.
const agencyOf = (r) => documentDistrictAgency(r);

function districtFilterOn(ctx) {
  const f = ctx.districtFilter?.() || {};
  return Boolean(f.ad || f.sd);
}

function rateLocation(r) {
  const key=JSON.stringify([r.agency,r.county,r.entity_type]);
  if (!data.locations.has(key)) {
    const item=geography({name:r.agency,county:r.county,type:r.entity_type},
      {districtsFor:(name,opts)=>data.legislative?.lookup(name,opts)});
    const labels=xs=>xs.map(k=>areaName(k)).join(", ");
    data.locations.set(key,{ad:labels(item.ad),sd:labels(item.sd)});
  }
  return data.locations.get(key);
}
function ordered(rows,filters,ctx) {
  return sortSchedules(rows,rateSortFor(filters),{
    entity:r=>typeName(r.entity_type),ad:r=>rateLocation(r).ad,sd:r=>rateLocation(r).sd,
    publisherPage:r=>scheduleEvidence(r,ctx).originalPage || null,
  });
}
// Both views and their example totals start from these same schedule rows.
function listed(ctx, { agency, skip, filters = selection } = {}) {
  const rows = filterSchedules(agency ? agency.rows : data.built.rows, filters, { skip });
  return districtFilterOn(ctx) && ctx.rowPassesDistricts ? rows.filter((r) => ctx.rowPassesDistricts(...agencyOf(r))) : rows;
}

const BOXES = {
  fy: { key:"scfy", label:"Fiscal year", sort:"num", text:v => v === NONE ? "(no dated evidence)" : fmtFy(v), value:scheduleYearEvidence },
  scope: { key:"scscope", label:"Land use", tree:true, sort:"given", preserveParentSelection:true,
    text:v => landUseFilterLabel(scheduleLandUseParam(v)), options:rows =>
      landUseTree(rows,scheduleLandUseTag,splitChoice(selection.scope).map(scheduleLandUseParam).filter(Boolean).join("|"),{supported:data.built.rows}),
    note:"The land use the printed rate applies to; this is not what was charged or paid." },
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
  return Boolean(filters.q.trim() || filters.compare || filters.entity) || Object.keys(BOXES).some((k) => filters[k]) || districtFilterOn(ctx);
}

function clearFilters(ctx) {
  ctx.clearDistrictFilter?.();
  change(ctx, { q: "", entity: "", compare: "", roster: "", sort: "agency", dir: "asc", ...Object.fromEntries(Object.keys(BOXES).map((k) => [k, ""])) });
}

const typeName = (type) => type === "city_and_county" ? "City and county" : type ? entityTypeLabel(type) : "Type not recorded";
const classFor = a => a.cls === "other" ? scheduleEntityClass(a.type) : a.cls || scheduleEntityClass(a.type);
function scheduleEntityOptions(records) {
  const groups = new Map();
  for (const a of records) {
    const cls = classFor(a), type = a.type || NONE;
    if (!groups.has(cls)) groups.set(cls, new Map());
    const counts = groups.get(cls);
    counts.set(type, (counts.get(type) || 0) + 1);
  }
  return [...SCHEDULE_ENTITY_GROUPS].flatMap(([value, label]) => {
    const byType = groups.get(value);
    const children = byType ? [...byType].map(([type, count]) => ({
      value: value + ":" + type, label: typeName(type === NONE ? "" : type), count,
    })).sort((a,b) => a.label.localeCompare(b.label)) : [];
    return children.length ? [{ value, label, count: children.reduce((n, c) => n + c.count, 0), children }] : [];
  });
}
function rosterSource(ctx) {
  if (!ctx.loadCoverage) return Promise.resolve(null);
  if (!coverageSource) coverageSource = ctx.loadCoverage().then(coverage => {
    if (!Array.isArray(coverage?.agencies) || !coverage.agencies.length)
      throw Error("Jurisdiction roster unavailable");
    // A previous roster outage must not freeze comparison currentness on the
    // fallback publisher list after an authoritative roster becomes available.
    if (data && !data.absent && coverage?.agencies && data.coverageRoster !== coverage.agencies) {
      data.coverageRoster = coverage.agencies;
      data.priceSource = null;
      queueMicrotask(() => { if (!ctx.isCurrent || ctx.isCurrent()) ctx.rerender(); });
    }
    return coverage;
  }).catch(err => {
    coverageSource = null;
    throw err;
  });
  return coverageSource;
}
function entitySpec(ctx) {
  return {
    key: "scentity", label: "Entity type", tree: true, sort: "given",
    text: (key) => {
      const [cls,type] = key.split(":");
      return type ? typeName(type === NONE ? "" : type) : SCHEDULE_ENTITY_GROUPS.get(cls) || cls;
    },
    get: () => selection.entity, apply: (entity) => change(ctx, { entity }),
    options: () => rosterSource(ctx).catch(() => null).then(d =>
      scheduleEntityOptions(d?.agencies || [...data.built.byName.values()].map(a => ({type:a.entityType})))),
  };
}
function rateSortFor(filters) {
  return { col: filters.sort === "rate" && !filters.compare ? "agency" : filters.sort,
    dir: filters.sort === "rate" && !filters.compare ? "asc" : filters.dir };
}
export function comparisonLabel(key) {
  try {
    const parts = JSON.parse(key);
    if (!Array.isArray(parts) || ![4,6].includes(parts.length)) throw new Error("invalid rate group");
    const [basis, unit, status, dates, category, use] = parts;
    const when = typeof dates === "number" ? "FY " + dates + "–" + String(dates + 1).slice(-2) : dates;
    const base = [basisLabel(basis),unit,statusLabel(status),when];
    return (parts.length===4 ? ["Legacy unit/date group (may mix fees and uses)",...base] :
      [categoryLabel(category),landUseLabel(use)||"Land use not recorded",...base]).join(" · ");
  } catch { return "Selected rate group"; }
}
function comparisonControls(ctx) {
  const counts = new Map();
  const hasNumeric = new Set();
  for (const r of listed(ctx, {skip:"compare"})) {
    const key = scheduleScopedComparisonKey(r);
    if (key) {
      counts.set(key, (counts.get(key) || 0) + 1);
      if (rateValue(r) != null) hasNumeric.add(key);
    }
    // Preserve exact legacy URL scope only when the user has that link open.
    const legacy = scheduleComparisonKey(r);
    if (legacy && legacy===selection.compare) {
      counts.set(legacy,(counts.get(legacy)||0)+1);
      if (rateValue(r)!=null) hasNumeric.add(legacy);
    }
  }
  const options = [...counts].filter(([key,n]) => (n > 1 && hasNumeric.has(key)) || key === selection.compare)
    .sort((a,b) => b[1] - a[1] || comparisonLabel(a[0]).localeCompare(comparisonLabel(b[0])));
  if (selection.compare && !counts.has(selection.compare)) options.unshift([selection.compare,0]);
  const select = el("select", {id:"sched-compare", "aria-label":"Rate comparison group",
    onchange: e => change(ctx, { compare:e.currentTarget.value, sort:e.currentTarget.value ? "rate" : "agency", dir:e.currentTarget.value ? "desc" : "asc" }),
  }, el("option", {value:"", text:"All printed rates"}),
  options.map(([key,n]) => el("option", {value:key, selected:key === selection.compare, text:comparisonLabel(key) + " (" + fmtInt(n) + ")"})));
  return el("div", {class:"toolbar"},
    chip("Compare rates", select),
    el("span",{class:"muted",text:"Groups share recorded fee category, land use, units, status and dates. Check each local fee’s conditions; legacy links may mix categories or uses."}),
    selection.compare ? ["asc","desc"].map(dir => el("button", {class:"btn", type:"button",
      text:dir === "asc" ? "Fee low to high" : "Fee high to low",
      "aria-pressed":String(selection.sort === "rate" && selection.dir === dir),
      onclick:() => change(ctx, {sort:"rate", dir})})) : null);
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
    note: b.note,
    tree: b.tree,
    preserveParentSelection: b.preserveParentSelection,
    sort: b.sort,
    get: () => selection[k],
    apply: (raw) => change(ctx, { [k]: raw }),
    options: () => ready(ctx).then(() => {
      if (data.absent) return [];
      const rows = listed(ctx, { agency, skip: k });
      return b.options ? b.options(rows) : ctx.facetOptions(rows, b.value || ((r) => r[field]), b.text);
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
  if (selection.entity) { const spec = entitySpec(ctx); tags.push(ctx.filterTag("Entity type: " + ctx.boxSummary(spec, selection.entity), () => spec.apply(""))); }
  if (selection.compare) tags.push(ctx.filterTag("Compare: " + comparisonLabel(selection.compare), () => change(ctx, { compare:"", sort:"agency", dir:"asc" })));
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
  if (filters.entity) out.push({label:"Entity type", value:splitChoice(filters.entity).map(v => v.includes(":") ? typeName(v.split(":")[1]) : SCHEDULE_ENTITY_GROUPS.get(v) || v).join(" or ")});
  if (filters.compare) out.push({label:"Comparable rate group", value:comparisonLabel(filters.compare)});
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
  const rows = data.regional.filter(r => !selection.entity || agency || r.schedules.some(name => { const a = data.built.byName.get(name); return a && scheduleEntityMatches(selection.entity, a.entityType); })).filter(r => !agency || r.schedules.includes(agency)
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
  return el("td", { class: r.rate ? "num" : "num sched-unpriced", title: r.rate ? null : "Printed text only; no usable numeric rate is recorded." },
    el("span",{text:displayRate(r)}),
    !r.rate && /^\s*\$?\s*\d/.test(r.rate_as_printed || "") ? el("span",{class:"sched-grid-label",text:"Printed only; no usable numeric rate."}) : null,
    collectionCessation(r) ? el("span",{class:"sched-grid-label",text:"Collection ceased; historical evidence only."}) : null);
}

function scheduleEvidence(r, ctx) {
  // A schedule's document may already be published under another source id:
  // the same file (by SHA-256) opens in our panel either way.
  const bySha = ctx.sourceIdBySha && ctx.sourceIdBySha.get(r.source_sha256);
  const ev = evidenceFor(bySha && !(ctx.sourceById && ctx.sourceById.has(r.source_id)) ? { ...r, source_id: bySha } : r,
    (id) => Boolean(ctx.sourceById && ctx.sourceById.has(id)));
  const originalPage = ev.format ? null : publisherPage(ctx.sourceById?.get(ev.sourceId), ev.page, r);
  const off = ev.format ? ctx.officialUrl(ev.url) : publisherRowUrl(ev.url, originalPage);
  return { ev, off, originalPage };
}

function evidenceCell(r, ctx) {
  const { ev, off, originalPage } = scheduleEvidence(r, ctx);
  return el("td", { class: "col-evidence" }, el("span", { class: ev.format ? "ev-links native-evidence" : off && !originalPage ? "ev-links page-unverified" : "ev-links" },
    ev.sourceId ? el("button", {
      class: "pdf-btn", type: "button", text: ev.page ? `p.${ev.page}` : "Open",
      title: ev.page ? `Open the document at page ${ev.page}` : "Open the document",
      onclick: () => ctx.openDoc(ev.sourceId, ev.page),
    }) : null,
    ev.format && ev.locator ? el("span", { class: "muted native-coordinate", text: ev.locator }) : null,
    off ? el("a", {
      class: "pdf-btn ext", href: off, target: "_blank", rel: "noopener",
      title: ev.format ? "Official publisher source (may change)" : originalPage ? `Official source, page ${originalPage}` : "Official source; publisher page unverified",
      "aria-label": ev.format ? "Official publisher source (may change)" : originalPage ? "Official source" : "Official source; publisher page unverified",
      text: ev.format ? ev.format.toUpperCase() + " ↗" : originalPage ? ev.sourceId ? "↗" : `p.${originalPage} ↗` : "↗",
    }) : null,
    off && !ev.format && !originalPage ? el("small",{class:"publisher-page-note",text:"Page unverified"}) : null));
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
    ["Native source format", r.source_format],
    ["Native coordinate", r.source_native_locator],
    ["Captured native value", r.source_native_locator ? r.rate_as_printed : ""],
    ["Capture SHA-256", r.source_native_locator ? r.source_sha256 : ""],
    ["Calculation", r.methodology_formula],
    ["Indexing rule", r.indexing_rule],
    ["Nexus study", r.nexus_study],
    ["Table", r.table_as_printed],
    ["Unit note", r.unit_note_as_printed],
    ...footnoteParts(r.footnote_as_printed).map((f) => ["Footnote", f]),
    ["Date", r.date_as_printed],
    ["Ends", r.end_date],
    ["Tier", r.tier_or_band],
    ["Exemptions and credits", r.exemptions_credits],
    ["Indexing rule", r.indexing_rule],
    ["Nexus study", r.nexus_study],
    ["Subtotal label", r.subtotal_label],
    ["Printed subtotal", r.subtotal_printed_usd],
    ["Subtotal components", r.subtotal_components],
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

// The two rate tables share optional fields but have different default
// layouts. Keep the old statewide numeric setting readable across updates.
const statewideDefaults = ["category", "land", "rate", "unit", "basis", "status", "dates", "printed", "evidence"];
const agencyDefaults = ["rate", "unit", "dates", "status", "printed", "evidence"];

function savedRateColumns(key, defaults, allowed) {
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (Array.isArray(saved)) return new Set(saved.filter(k => allowed.has(k)));
    if (defaults === statewideDefaults) {
      const old = JSON.parse(localStorage.getItem("mfa:schedule-rate-hidden:v1"));
      if (Array.isArray(old)) return new Set(defaults.filter((_, i) => !old.includes(i + 2)));
    }
  } catch {}
  return new Set(defaults);
}

function publisherCell(r, ctx) {
  const { ev, off, originalPage } = scheduleEvidence(r, ctx);
  const page = originalPage && off?.endsWith("#page=" + originalPage);
  return el("td", {}, off ? el("a", {
    class: "pdf-btn ext", href: off, target: "_blank", rel: "noopener",
    text: ev.format ? ev.format.toUpperCase() + " ↗" : page ? "p." + originalPage + " ↗" : "Page unverified ↗",
    "aria-label": page ? "Publisher’s copy, page " + originalPage : ev.format ? "Publisher’s copy" : "Publisher’s copy; page unverified",
  }) : "—");
}

// Only construct selected columns. A single menu controls every program in an
// agency's printed schedule. The land-use matrix above it stays independent.
function rateColumns(ctx, agency = false) {
  const key = agency ? "mfa:schedule-agency-columns:v2" : "mfa:schedule-rate-columns:v2";
  const defaults = agency ? agencyDefaults : statewideDefaults;
  const fixed = agency ? ["land"] : ["agency", "program"];
  const text = read => r => el("td", { text: read(r) || "—" });
  const field = name => text(r => r[name]);
  const groups = [
    ["Rates", [
      ["agency", "Agency", r => el("td", {}, agencyLink(r.agency, ctx)), "agency", "agencies"],
      ["program", "Program", field("fee_program"), "program"],
      ["category", "Category", text(r => categoryLabel(scheduleCategory(r))), "category", "category"],
      ["land", "Applies to", r => el("td", {}, landUseText(r), r.applicability_conditions
        ? el("div", { class: "muted sched-cond", text: conditionParts(r.applicability_conditions).join("; ") }) : null), "land", "scope"],
      ["rate", agency ? "Amount" : "Rate", rateCell, selection.compare ? "rate" : "", "", "num"],
      ["unit", agency ? "Per" : "Unit", text(agency ? scheduleUnit : scheduleDisplayUnit), "displayUnit"],
      ["basis", "Basis", text(r => basisLabel(r.basis)), "basis", "basis"],
      ["status", "Status", text(r => statusLabel(r.rate_status)), "status", "status"],
      ["dates", "Dates", r => el("td", { class: agency ? "" : "num", text: scheduleDate(r, agency) }), "date", "", agency ? "" : "num"],
      ["printed", "Printed", printedCell],
      ["evidence", "Evidence", r => evidenceCell(r, ctx), "", "", "col-evidence"],
    ]],
    ["Jurisdiction and purpose", [
      ["county", "County", field("county"), "county", "county"],
      ["entity", "Entity type", text(r => entityTypeLabel(r.entity_type)), "entity", "entity"],
      ["ad", "Assembly districts", text(r=>rateLocation(r).ad), "ad", "legislative"],
      ["sd", "Senate districts", text(r=>rateLocation(r).sd), "sd", "legislative"],
      ["issuer", "Agency as printed", field("agency_as_printed")],
      ["type", "Fee type", text(r => feeTypeLabel(r.normalized_fee_type)), "type", "type"],
      ["purpose", "Purpose", text(r => purposeLabel(r.purpose_category)), "purpose", "purpose"],
      ["fund", "Fund", field("fund")],
    ]],
    ["Use and calculation", [
      ["use", "Land use as printed", field("land_use_as_printed"), "use"],
      ["unitText", "Unit as printed", field("unit_as_printed"), "unit"],
      ["unitNote", "Unit note", field("unit_note_as_printed")],
      ["tier", "Tier or zone", field("tier_or_band"), "tier"],
      ["conditions", "Conditions", field("applicability_conditions")],
      ["credits", "Exemptions and credits", field("exemptions_credits")],
      ["formula", "Formula", field("methodology_formula")],
      ["indexing", "Indexing rule", field("indexing_rule")],
      ["footnotes", "Footnotes", text(r => footnoteParts(r.footnote_as_printed).join("\n"))],
    ]],
    ["Dates and authority", [
      ["start", "Effective start", field("effective_date"), "start"],
      ["end", "Effective end", field("end_date"), "end"],
      ["dateText", "Date as printed", field("date_as_printed")],
      ["instrument", "Adopted by", field("adopting_instrument")],
      ["local", "Local authority", field("local_authority")],
      ["statute", "Statutory authority", field("statutory_authority")],
      ["authorityPage", "Authority page", field("authority_page")],
      ["study", "Nexus study", field("nexus_study")],
    ]],
    ["Source", [
      ["amountText", "Rate as printed", field("rate_as_printed")],
      ["table", "Table as printed", field("table_as_printed")],
      ["row", "Row as printed", field("row_as_printed")],
      ["printedPage", "Printed page", field("printed_page")],
      ["publisherPage", "Publisher page", r => publisherCell(r, ctx)],
      ["sourceFormat", "Source format", field("source_format")],
      ["nativeCoordinate", "Native coordinate", field("source_native_locator")],
      ["source", "Source ID", field("source_id")],
      ["record", "Rate ID", field("schedule_row_id")],
      ["review", "Review", field("review_status")],
    ]],
  ];
  // The individual schedule already names the program above each table.
  const options = groups.map(([title, fields]) =>
    [title, fields.filter(([k]) => !fixed.includes(k) && !(agency && ["agency", "program"].includes(k)))]);
  const columns = new Map(groups.flatMap(([, fields]) => fields.map(column => [column[0], column])));
  const allowed = new Set(options.flatMap(([, fields]) => fields.map(([k]) => k)));
  const order = [...fixed, ...defaults, ...[...allowed].filter(k => !defaults.includes(k))];
  let visible = savedRateColumns(key, defaults, allowed);
  const draws = [];
  const inputs = new Map();
  const update = () => {
    try { localStorage.setItem(key, JSON.stringify([...visible])); } catch {}
    for (const draw of draws) draw();
  };
  const picker = el("details", { class: "schedules-column-menu sched-rate-menu" },
    el("summary", { class: "btn", text: "Columns", "aria-label": agency ? "Agency rate columns" : "Printed rate columns" }),
    el("div", { class: "sched-column-options" },
      options.map(([title, fields]) => el("fieldset", {}, el("legend", { text: title }),
        fields.map(([k, label]) => {
          const input = el("input", { type: "checkbox", value: k, checked: visible.has(k), onchange: e => {
            if (e.target.checked) visible.add(k);
            else visible.delete(k);
            update();
          } });
          inputs.set(k, input);
          return el("label", { class: "cf-row" }, input, el("span", { text: label }));
        }))),
      el("button", { type: "button", class: "btn", text: "Reset columns", onclick: () => {
        visible = new Set(defaults);
        for (const [k, input] of inputs) input.checked = visible.has(k);
        update();
      } })));

  function table(rows) {
    const head = el("thead");
    const body = el("tbody", { class: agency ? "" : "sched-rate-rows" });
    // Reuse cells when a reader changes columns. Preserve an already-open
    // transcription and avoid repeatedly building its links and footnotes.
    const records = rows.map(row => ({ row, tr: el("tr"), cells: new Map() }));
    body.append(...records.map(record => record.tr));
    function draw() {
      const shown = order.filter(k => fixed.includes(k) || visible.has(k)).map(k => columns.get(k));
      head.replaceChildren(el("tr", {}, shown.map(([key, label, , sort, box, cls = ""]) => {
        const spec = !agency && box && ctx.colFilterButton ? box==="entity" ? entitySpec(ctx) :
          box==="legislative" ? districtBoxSpecs(ctx)[0] : boxSpec(ctx,box) : null;
        if (key==="rate" && !sort) return el("th",{scope:"col",class:cls,text:label,
          title:"Select a group with matching units and dates to sort by amount."});
        return sortTh(label,sort || key,ctx,cls,spec);
      })));
      if (!rows.length) {
        body.replaceChildren(el("tr", { class: "empty-row" }, el("td", { colspan: shown.length, text: "No rate matches these filters." })));
        return;
      }
      for (const {row, tr, cells} of records) {
        tr.replaceChildren(...shown.map(([k, label, render]) => {
          if (!cells.has(k)) {
            const cell = render(row);
            cell.setAttribute("data-heading", label);
            if (!defaults.includes(k) && !fixed.includes(k)) cell.setAttribute("class", "sched-detail");
            cells.set(k, cell);
          }
          return cells.get(k);
        }));
      }
    }
    draws.push(draw);
    draw();
    return el("div", { class: "table-scroll sched-rate-scroll", tabindex: "0", role: "region", "aria-label": "Printed rates" },
      el("table", { class: "grid schedules-grid" }, head, body));
  }
  return { picker, table };
}

function scheduleSearch(ctx, placeholder) {
  return el("input", {
    id: "sched-q", type: "search", value: selection.q, placeholder, autocomplete: "off", spellcheck: "false",
    oninput: (e) => {
      clearTimeout(searchTimer);
      const input = e.target, v = input.value;
      searchTimer = setTimeout(() => {
        // Back/forward, agency navigation and tab switches can replace the
        // input before this delayed update. Never overwrite their selection.
        if (!input.isConnected || document.getElementById("sched-q") !== input || (ctx.isCurrent && !ctx.isCurrent())) return;
        change(ctx, { q: v });
        const box = document.getElementById("sched-q");
        if (box) {
          box.focus();
          box.setSelectionRange?.(v.length, v.length);
        }
      }, 140);
    },
  });

}

function projectSource() {
  const today=new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Los_Angeles"}).format(new Date());
  const confirmations = data.coverageRoster ? data.confirmations : null;
  if (data.priceSource?.today!==today || data.priceSource?.confirmations !== confirmations) {
    const current=new Set();
    const roster=data.coverageRoster || data.built.agencies.map(a=>({name:a.name,county:a.county,type:a.entityType,cls:scheduleEntityClass(a.entityType)}));
    scheduleCoverage(roster,data.built.rows,today,confirmations,current);
    data.priceSource={current,today,rates:data.byId,examples:data.examples,nativeSources:data.nativeSources,confirmations,currentEvidenceUnavailable:confirmations === null};
  }
  return data.priceSource;
}

function comparisonPanel(ctx,list) {
  if (!data.examples.size) return null;
  const filter={...selection,agency:"",agencies:"",entity:"",county:""};
  const query=filter.q.trim().toLowerCase();
  if (query && list.length && list.every(r=>r.agency.toLowerCase().includes(query) ||
      r.county.toLowerCase().includes(query))) filter.q="";
  const selected=filtersOn({},filter) ? scheduleIds(filterSchedules(data.built.rows,filter)) : undefined;
  const location=ctx.districtFilter?.() || {};
  const scheduleFilters=filterWords(selection).map(({label,value})=>label+" · "+value);
  for(const key of ["ad","sd"]) if(location[key]) scheduleFilters.push(key.toUpperCase()+" "+location[key]);
  return projectPanel({...ctx,...projectSource(),selection,selected,scheduleFilters,district:districtFilterOn(ctx),
    targets:new Set(list.map(r=>r.agency)),category:boxSpec(ctx,"category"),
    publisher:r=>scheduleEvidence(r,ctx).off,page:r=>evidenceCell(r,ctx),agencyLink:name=>agencyLink(name,ctx),
    update:patch=>{Object.assign(selection,patch);ctx.onSelect?.({...selection});}});
}

function fillStatewide(view, ctx) {
  const list = ordered(listed(ctx),selection,ctx);
  const includedIds = filtersOn(ctx) ? scheduleIds(list) : undefined;
  const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
  if (selection.page > pages) selection.page = pages;
  const start = (selection.page - 1) * PAGE_SIZE;
  const pageRows = list.slice(start, start + PAGE_SIZE);
  const agencies = new Set(list.map((r) => r.agency)).size;
  const boxes = ctx.filterBoxButton ? Object.keys(BOXES).map((k) => ctx.filterBoxButton(boxSpec(ctx, k))) : [];
  const search = scheduleSearch(ctx, "Jurisdiction, county, fee or land use");
  const rates = rateColumns(ctx);
  append(view,
    selection.agency ? el("p", { class: "muted", text: `No agency named ${selection.agency} has fee schedules.` }) : null,
    el("div", { class: `toolbar schedules-toolbar${filtersOpen ? " open" : ""}` },
      chip("Search", search),
      ctx.filterBoxButton?.(entitySpec(ctx)),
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
    comparisonPanel(ctx,list),
    examplesTable(ctx, includedIds),
    scheduleCoverageBox(ctx, list),
    el("details", {class:"sched-printed-all sched-all-fees", open:rawOpen || selection.page > 1 || Boolean(selection.compare) || selection.sort !== "agency", ontoggle:e => {rawOpen=e.currentTarget.open;}},
      el("summary", {text:"Printed fee rates (" + fmtInt(list.length) + ")"}),
      comparisonControls(ctx),
      el("p", { class:"muted", text:"To sort by fee amount, first select a group with the same basis, unit, status and date period." }),
    el("p", {},
      "A schedule may include charges collected for a different agency. Check the program and conditions before attributing a rate. Each row is a printed cell from ",
      el("code", { text: SCHEDULES_PATH }),
      ". Check each rate’s dates and status. Historical, proposed and maximum rates appear alongside adopted and reported fees. A cell that prints no amount (N/A, or a footnote marker) shows what is printed and has no rate. Select an agency's name for its schedule and example homes."),
    rejectedNote(data.rejected),
    el("div", { class: "toolbar" }, rates.picker),
    rates.table(pageRows),
    pages > 1 ? el("div", { class: "pager" },
      el("button", { class: "btn", type: "button", text: "Prev", disabled: selection.page <= 1, onclick: () => change(ctx, { page: selection.page - 1 }) }),
      el("span", { class: "muted", text: `page ${selection.page} of ${pages}` }),
      el("button", { class: "btn", type: "button", text: "Next", disabled: selection.page >= pages, onclick: () => change(ctx, { page: selection.page + 1 }) })) : null),
    regionalDirectory(ctx));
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
    : ordered(listed(ctx,{filters}),filters,ctx);
  const pageUrl = (name) => (ctx.siteHref ? ctx.siteHref({ view: "schedules", scagency: name }) : "");
  const official = (r) => {
    const {ev, off: href, originalPage: page} = scheduleEvidence(r, ctx);
    return href ? { text: ev.format ? ev.format.toUpperCase() + ": " + ev.locator : page ? `p.${page}` : "document (publisher page unverified)", href } : "";
  };
  return {
    label: one ? one.name : "Schedules",
    base: one ? `${one.name} schedules` : "schedules",
    subtitle: one ? one.name : "",
    rows,
    filters: [...(one ? [{ label: "Agency", value: one.name }] : []), ...filterWords(filters)],
    agency: agencyOf,
    intro: "One row for each printed rate cell, as the agency's schedule prints it.",
    note: "Rates are as printed. Subtotal checks are separate from individual rates. Printed amounts without a usable numeric rate are not prices." +
      (data.nativeRowsWithheld ? " " + nativeWarning() : ""),
    columns: [
      { key: "agency", label: "Agency", kind: "link", value: (r) => (ctx.siteLink ? ctx.siteLink(r.agency, { view: "schedules", scagency: r.agency }) : r.agency) },
      { key: "county", label: "County", value: (r) => r.county },
      { key: "program", label: "Program", value: (r) => r.fee_program },
      { key: "type", label: "Fee type", value: (r) => feeTypeLabel(r.normalized_fee_type) },
      { key: "purpose", label: "Purpose", value: (r) => purposeLabel(r.purpose_category) },
      { key: "category", label: "Category", value: (r) => categoryLabel(scheduleCategory(r)) },
      { key: "land", label: "Land use", value: landUseText },
      { key: "calculation", label: "Calculation", value: (r) => r.methodology_formula || "" },
      { key: "tier", label: "Tier / zone", value: (r) => r.tier_or_band || "" },
      { key: "nexus", label: "Nexus study", value: (r) => r.nexus_study || "" },
      { key: "indexing", label: "Indexing rule", value: (r) => r.indexing_rule || "" },
      { key: "exemptions", label: "Exemptions and credits", value: (r) => r.exemptions_credits || "" },
      { key: "subtotal_label", label: "Subtotal label", value: (r) => r.subtotal_label || "" },
      { key: "subtotal", label: "Printed subtotal", value: (r) => r.subtotal_printed_usd || "" },
      { key: "subtotal_components", label: "Subtotal components", value: (r) => r.subtotal_components || "" },
      { key: "conditions", label: "Conditions", value: (r) => conditionParts(r.applicability_conditions).join("; ") },
      { key: "rate", label: "Rate as printed", value: (r) => r.rate_as_printed },
      { key: "unit", label: "Unit", value: scheduleDisplayUnit },
      { key: "basis", label: "Basis", value: (r) => basisLabel(r.basis) },
      { key: "status", label: "Status", value: (r) => statusLabel(r.rate_status) },
      { key: "effective", label: "Effective", value: (r) => r.effective_date },
      { key: "end_date", label: "Ends", value: (r) => r.end_date },
      { key: "date_as_printed", label: "Date as printed", value: (r) => r.date_as_printed },
      { key: "source_format", label: "Source format", value: r => r.source_format || "" },
      { key: "native_locator", label: "Native coordinate", value: r => r.source_native_locator || "" },
      { key: "official", label: "Publisher's copy", kind: "link", value: official },
    ],
    csv: [
      ...SCHEDULE_EXPORT_COLUMNS.map((k) => ({ key: k, value: (r) => (k === "official_source_url" ? ctx.officialUrl(r[k]) || "" : r[k] ?? "") })),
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
  if (filters.sort==="agency" && !filtersOn(ctx, filters)) return agency;
  const filtered=listed(ctx,{agency,filters});
  const rows=byCategory || filters.sort==="agency" ? filtered : ordered(filtered,filters,ctx);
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


// These are exact native-source observations used for corroboration or held
// for interpretation. Do not mix them into the fee table or model examples.
function supplementaryNativeEvidence(name, ctx) {
  const sources = [...data.nativeSources.values()].filter(s => s.agency === name && s.records.some(r=>!r.schedule_row_id));
  if (!sources.length) return null;
  return el("details", {class:"sched-native-sources"},
    el("summary", {text:"Supplementary native source evidence (not additional payable fees)"}),
    sources.map(s=>{
      const entries=s.records.filter(r=>!r.schedule_row_id);
      const href=ctx.officialUrl(s.official_source_url);
      return el("section", {class:"stats-block"},
        el("h4", {text:s.source_format.toUpperCase() + " source"}),
        href ? el("a", {href,target:"_blank",rel:"noopener",text:"Publisher's source (may change)"}) : null,
        s.note ? el("p",{text:s.note}) : null,
        el("p",{class:"muted",text:"SHA-256: "+s.source_sha256}),
        el("details",{},
          el("summary",{text:fmtInt(entries.length)+" exact native observations"}),
          el("div",{class:"table-scroll"},el("table",{class:"grid"},
            el("thead",{},el("tr",{},["Location","Program / scope","Exact source value","Evidence status"].map(text=>el("th",{scope:"col",text})))),
            el("tbody",{},entries.map(r=>el("tr",{},
              el("td",{text:r.source_native_locator}),
              el("td",{text:r.label || ""}),
              el("td",{text:r.raw_value}),
              el("td",{text:r.note || "Supplementary evidence"})))))))
      );
    }));
}

function fillAgency(view, agency, ctx) {
  const a = agencySchedule(agency, ctx);
  const filtered = filtersOn(ctx);
  const grouped = selection.sort === "category";
  const rates = rateColumns(ctx, true);
  const meta = [entityTypeLabel(a.entityType), a.county ? `${a.county} County` : "", count(a.sources.size, "document", "documents"), count(a.rows.length, "row", "rows")]
    .filter(Boolean).join(" · ");
  append(view,
    el("div", { class: "schedules-head" },
      el("a", { class: "back", href: ctx.agencyHref ? ctx.agencyHref("") : "#", text: "← All agencies", onclick: (ev) => { ev.preventDefault(); change(ctx, { agency: "" }, { top: true }); } }),
      el("h2", { text: a.name }),
      el("p", { class: "muted", text: meta })),
    el("div", { class: "toolbar" },
      chip("Search", scheduleSearch(ctx, "Fee, printed amount, unit or source")),
      ["category","type","basis","status","fy","scope"].map(k=>ctx.filterBoxButton?.(boxSpec(ctx, k, agency))),
      el("button", { class: "btn", type: "button", text: "Group by category", "aria-pressed": String(grouped),
        onclick: () => change(ctx, { sort: grouped ? "agency" : "category", dir: "asc" }) }),
      filtered ? el("button", { class: "btn", type: "button", text: "Clear", onclick: () => clearFilters(ctx) }) : null),
    filtered ? el("div", { class: "active-filters" }, filterTags(ctx)) : null,
    selection.entity && !scheduleEntityMatches(selection.entity, agency.entityType) ? el("p", {class:"muted", text:"This jurisdiction is outside the selected entity types. Clear the filter to see its schedule."}) : null,
    el("p", { class: "note", text: "Rate status · " + [...new Set(a.rows.map(r => statusLabel(r.rate_status)))].join(" · ") +
      (a.rows.some(r => r.rate_status === "proposed" || r.rate_status === "maximum_justified") ? ". Proposed and maximum rates do not establish the amount charged." : "") }),
    regionalDirectory(ctx, a.name),
    a.rows.some(r=>r.source_native_locator) ? el("p", {class:"muted", text:"Native evidence links open the publisher’s source, which may change. Captured values, coordinates and capture SHA-256 are in the printed cells; archived native files are not offered for download."}) : null,
    supplementaryNativeEvidence(a.name, ctx),
    scheduleFacts(a),
    subtotalTable(a.rows, ctx),
    examplesBlock(a, ctx, filtered),
    el("h3", { class: "sched-all-fees", text: filtered ? `Matching ${a.name} fees` : `All ${a.name} fees` }),
    a.rows.length ? feeGrid(a, ctx) : el("p", { class: "muted", text: "No rate matches these filters." }),
    a.rows.length ? el("details", { class: "sched-printed-all", open: !["category","agency"].includes(selection.sort) },
      el("summary", { text: `${filtered ? "Matching printed cells" : "Every printed cell"}, with the text as printed (${fmtInt(a.rows.length)})` }),
      el("div", { class: "toolbar" }, rates.picker),
      a.purposes.map((g) => el("section", { class: "stats-block" },
        el("h3", { class: "section-label", text: g.label }),
        g.programs.map((p) => programBlock(p, rates))))) : null);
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
    el("th", { scope: "col", class: "col-evidence", text: "Evidence" }));
  const body = el("tbody");
  for (const g of a.purposes) {
    body.append(el("tr", { class: "sched-grid-group" }, el("th", { scope: "rowgroup", colspan: classes.length + 2, text: g.label })));
    for (const p of g.programs) {
      const pages = new Map();
      for (const r of p.rows) {
        const key = JSON.stringify([r.source_sha256, r.physical_pdf_page, r.source_native_locator || "", r.official_source_url]);
        if (!pages.has(key)) pages.set(key, r);
      }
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
  return scheduleDisplayUnit(r) || basisLabel(r.basis);
}

// Display this source-backed warning without requiring an open disclosure.
// Do not infer cessation from a status code, an old date, or a zero amount.
function collectionCessation(r) {
  // This specific statement explicitly delimits the printed amount's operative
  // scope. Generic conditions (e.g. collected by a different agency) do not.
  return /\bceased collection of A-04 Drainage fees in 2025\b/i.test(r.applicability_conditions || "");
}
function gridConditions(r) {
  if (!r.applicability_conditions) return null;
  return el("details", {class:"sched-grid-label"},
    el("summary",{text:collectionCessation(r) ? "Collection ceased; historical evidence only." : "Applicability and conditions"}),
    el("div",{text:conditionParts(r.applicability_conditions).join("; ")}));
}

function gridCell(rows, cls) {
  if (!rows.length) return el("td", { class: "sched-grid-empty", text: "–" });
  const labels = cellLabels(rows, cls);
  const showStatus = new Set(rows.map(r => r.rate_status)).size > 1 ||
    rows.some(r => r.rate_status === "reported" || r.rate_status === "proposed" || r.rate_status === "maximum_justified");
  const entry = (r, i) => el("div", { class: "sched-grid-entry" },
    showStatus ? el("span", {class:"sched-grid-label", text:statusLabel(r.rate_status)}) : null,
    labels[i] ? el("span", { class: "sched-grid-label", text: labels[i] }) : null,
    el("span", { class: r.rate ? "sched-grid-amount" : "sched-grid-amount sched-unpriced", text: displayRate(r).trim() || "—" }),
    el("span", { class: "muted sched-grid-unit", text: ` ${scheduleUnit(r)}` }),
    !r.rate && /^\s*\$?\s*\d/.test(r.rate_as_printed || "") ? el("span",{class:"sched-grid-label",text:"Printed only; no usable numeric rate."}) : null,
    gridConditions(r));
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
    rows.some(collectionCessation) ? el("span",{class:"sched-grid-label",text:"Some amounts are historical only; collection ceased. See the conditions below."}) : null,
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

function programBlock(p, rates) {
  return el("div", { class: "schedules-program" },
    el("h4", {}, p.program, el("span", { class: "muted schedules-type", text: ` ${feeTypeLabel(p.feeType)}` })),
    p.table ? el("p", { class: "muted schedules-table-name", text: p.table }) : null,
    rates.table(p.rows));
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
  const cards = EXAMPLES.map((e) => {
    const source=ex.get(e.id);
    const p=priceProject(a.name,e,source,data.byId,{...projectSource(),selected:includedIds});
    if (!p) return null;
    return exampleCard(e,filterExample(source,includedIds),byId,ctx,school,filtered,p);
  });
  if (!cards.some(Boolean)) return null;
  return el("section", { class: "stats-block sched-examples" },
    el("h3", { text: school ? "What a new home pays this school district" : "What a new home pays here" }),
    el("p", { class: "muted sched-ex-intro", text: school
      ? "These estimates are per home and include this school district’s facilities fees only. Municipal fees are separate."
      : "Market-rate examples per home. Each price covers this agency only. Check each case for land use, subdivision, service and credit assumptions." }),
    el("div", { class: "sched-ex-cards" }, cards));
}

function exampleCard(e, x, byId, ctx, schoolDistrict, filtered, p) {
  if (!x || x.total == null) return null;
  const lines = el("tbody");
  for (const l of x.lines) {
    const r = byId.get(l.rowId);
    lines.append(el("tr", {},
      el("td", {}, l.program, el("div", { class: "muted sched-how", text: [l.inputs, cleanNote(l.note)].filter(Boolean).join(" · ") })),
      el("td", { class: l.amount == null ? "num muted" : "num", text: l.amount != null ? usd(Math.round(l.amount*100)) : l.how === "rate presently unknown" ? "Rate presently unknown" : "Not computed" }),
      r ? evidenceCell(r, ctx) : el("td", {})));
  }
  return el("article", { class: "sched-ex-card" },
    el("h4", { text: e.label }),
    el("p", { class: "muted sched-ex-spec", text: e.spec }),
    el("div", { class: "sched-ex-total" },
      el("span", { class: "sched-ex-amount", text: usd(p.anchor) }),
      el("span", { class: "sched-ex-of", text: (filtered ? " in selected fees" : schoolDistrict ? " in school fees" : " in local fees") + (p.townhomeScope ? " (scenario only)" : "") + (p.complete ? "" : " (some not included)") })),
    p?.basis==="range" ? el("p",{class:"sched-ex-scen",text:"Range "+usd(p.low)+"–"+usd(p.high)+". The comparison uses the midpoint. The lines below show "+p.scenarios[0].label+" ("+usd(p.scenarios[0].cents)+")."}) : null,
    p?.freshness!=="current" ? el("p",{class:"muted",text:p?.freshness==="ended"?"Published end date passed.":"Check the schedule dates and review status."}) : null,
    p?.basis==="range" ? priceDetails(p,{page:r=>evidenceCell(r,ctx)}) : null,
    p?.townhomeScope ? el("p", { class: "muted sched-ex-scen", text: p.townhomeScope }) : null,
    x.scenario ? el("p", { class: "muted sched-ex-scen", text: x.scenario }) : null,
    el("table", { class: "grid sched-ex-lines" },
      el("thead", {}, el("tr", {},
        el("th", { scope: "col", text: "Fee" }),
        el("th", { scope: "col", class: "num", text: "Amount" }),
        el("th", { scope: "col", class: "col-evidence", text: "Evidence" }))),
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
  all=all.map(([name,cases])=>[name,new Map([...cases].map(([id,x])=>{
    const p=priceProject(name,EXAMPLES.find(m=>m.id===id),x,data.byId,{...projectSource(),selected:includedIds});
    return [id,p ? { ...x,total:p.anchor/100,complete:p.complete,townhomeScope:p.townhomeScope } : null];
  }))]).filter(([,cases])=>[...cases.values()].some(x=>x?.total!=null));
  const local=all.filter(([name])=>["city","county","combined"].includes(projectIssuer(typeOf(name))));
  const schools=all.filter(([name])=>isSchoolDistrict(typeOf(name)));
  const other=all.filter(([name])=>!isSchoolDistrict(typeOf(name)) && !["city","county","combined"].includes(projectIssuer(typeOf(name))));
  const make = (list, label, intro) => {
    if (!list.length) return null;
    const panel = el("details", {class:"sched-printed-all sched-ex-nav", open:examplesOpen.has(label)},
      el("summary", {text:label + " (" + count(list.length, "jurisdiction", "jurisdictions") + ")"}));
    panel.ontoggle = () => { if (panel.open) {examplesOpen.add(label); if (panel.children.length === 1) panel.append(summaryTable(list, ctx, label, intro)); } else examplesOpen.delete(label); };
    if (examplesOpen.has(label)) panel.append(summaryTable(list, ctx, label, intro));
    return panel;
  };
  return [
    make(local,"All three homes · cities and counties","All dates in the selected schedules, rounded to whole dollars. A range uses its midpoint. * Partial."),
    make(schools,"All three homes · school districts","School facilities only. All dates in the selected schedules, rounded to whole dollars. * Partial."),
    make(other,"All three homes · special districts and other agencies","Each issuer separately. All dates in the selected schedules, rounded to whole dollars. * Partial."),
  ];
}

export function sortExampleRows(rows, model, dir) {
  const tie=(a,b)=>a[0].localeCompare(b[0]);
  return [...rows].sort((a,b)=>{
    const x=a[1].get(model)?.total, y=b[1].get(model)?.total;
    const mx=x==null||!Number.isFinite(x), my=y==null||!Number.isFinite(y);
    if (mx||my) return mx===my?tie(a,b):mx?1:-1;
    return (dir==="desc"?y-x:x-y)||tie(a,b);
  });
}
function summaryTable(list, ctx, title, intro) {
  const body = el("tbody");
  const head = el("thead");
  let model = "", dir = "asc";
  function draw() {
    const button = e => el("th", {scope:"col",class:"num sortable"+(model===e.id?" sort-"+dir:""),
      "aria-sort":model===e.id?(dir==="asc"?"ascending":"descending"):"none",title:e.spec},
      el("button",{type:"button",class:"th-btn",text:e.id==="townhome" ? e.label+" (scenario only)" : e.label,onclick:()=>{
        dir=model===e.id&&dir==="desc"?"asc":"desc";model=e.id;draw();head.querySelector('[aria-sort="'+(dir==="asc"?"ascending":"descending")+'"] button')?.focus();
      }}));
    head.replaceChildren(el("tr", {},el("th",{scope:"col",text:"Jurisdiction"}),EXAMPLES.map(button)));
    body.replaceChildren(...(model ? sortExampleRows(list,model,dir) : list).map(([name, ex]) => el("tr", {},
      el("td", {}, agencyLink(name, ctx)),
      EXAMPLES.map((e) => {
        const x = ex.get(e.id);
        const has = x && x.total != null;
        const partial = has && !x.complete ? el("span", { class: "sched-partial", title: "Some of this agency's fees are not included", text: " *" }) : null;
        if (has && e.id==="townhome") {
          // The separate three-home summary must not turn a conditional
          // scenario into an unqualified price. Use native details so scope
          // remains reachable by touch and keyboard without a tooltip.
          const scope = x.townhomeScope || "Classification not recorded for this sample; verify printed land-use conditions.";
          return el("td", {},
            el("div",{class:"num"},money(x.total),partial),
            el("details",{class:"muted"},el("summary",{text:"Scenario only · scope"}),el("p",{text:scope})));
        }
        return el("td", { class: "num" }, has ? money(x.total) : "",partial);
      }))));
  }
  draw();
  return el("section", { class: "stats-block sched-examples" },
    el("p", { class: "muted sched-ex-intro", text: intro + " Townhome amounts are conditional scenarios, not determinations of local classification. Expand Scope by a townhome amount for its assumptions. Select a home type to sort its estimates high or low." }),
    el("div", { class: "table-scroll" }, el("table", { class: "grid sched-ex-summary", "aria-label":title }, head,body)));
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

function statusText(a) {
  const status = scheduleCoverageStatus(a);
  if (status !== "study") return ROSTER_STATUS.get(status);
  const evidence = [a.parklandFactors && "Parkland formula", a.proposals && "Proposed rates", a.studyLimits && "Study limits"];
  return evidence.filter(Boolean).join(" · ");
}

function fillRosterOnly(view, name, ctx) {
  const back = agencyLink("",ctx);
  back.textContent = "← All jurisdictions";
  const message = el("p", {class:"muted", text:"Checking jurisdiction records…"});
  view.append(el("div", {class:"schedules-head"}, back, el("h2", {text:name})), message);
  rosterSource(ctx).then(d => {
    if (!view.isConnected) return;
    const a = d?.agencies.find(r => r.name === name);
    message.textContent = a
      ? [typeName(a.type), a.county || "", "No matched printed rate is on file for this roster entry. This is not a zero fee."].filter(Boolean).join(" · ")
      : "No matching jurisdiction or published schedule was found.";
  }).catch(() => {if(view.isConnected) message.textContent = "Jurisdiction roster unavailable.";});
}

const rosterColumns = [
  ["county", "County", a => a.county], ["type", "Entity type", a => typeName(a.type)],
  ["docs", "Documents", a => a.documents.size], ["rates", "Adopted or reported rates", a => a.rates],
  ["programs", "Program labels", a => programEvidenceCounts(a).labels],
  ["currentPrograms", "Labels with current rates", a => programEvidenceCounts(a).current],
  ["methodPrograms", "Labels with methods / area factors", a => programEvidenceCounts(a).withMethods],
  ["latest", "Latest start", a => a.latest], ["status", "Schedule status", a => statusText(a)],
  ["rateProgramNames", "Named programs with numeric rates", a => a.ratePrograms?.size],
  ["purposes", "Purposes", a => a.ratePurposes?.size],
  ["units", "Printed units", a => a.rateUnits?.size],
  ["current", "Rates with current evidence", a => a.dated],
  ["proposal", "Proposed rates", a => a.proposals],
  ["limit", "Study limits", a => a.studyLimits],
  ["parkland", "Parkland formulas", a => a.parklandFactors],
];
const defaultRosterColumns = ["county", "type", "programs", "currentPrograms", "status"];
const rosterColumnPref = "mfa:schedule-roster-columns:v2";
function visibleRosterColumns() {
  try {
    const saved = JSON.parse(localStorage.getItem(rosterColumnPref));
    if (Array.isArray(saved)) return saved.filter(k => rosterColumns.some(x => x[0] === k));
  } catch {}
  return [...defaultRosterColumns];
}
function putRosterColumns(cols) {
  try { localStorage.setItem(rosterColumnPref, JSON.stringify(cols)); } catch {}
}
export function sortRosterRows(rows, key, dir) {
  const read = key === "name" ? a => a.name : rosterColumns.find(([k]) => k === key)?.[2] || (a => a.name);
  const sign = dir === "desc" ? -1 : 1;
  const tie = (a,b) => a.name.localeCompare(b.name) || (a.county || "").localeCompare(b.county || "");
  return [...rows].sort((a,b) => {
    const x=read(a), y=read(b);
    const missingX=x==null||x==="", missingY=y==null||y==="";
    if (missingX || missingY) return missingX === missingY ? tie(a,b) : missingX ? 1 : -1;
    return sign * (typeof x === "number" ? x-y : String(x).localeCompare(String(y))) || tie(a,b);
  });
}

function scheduleCoverageBox(ctx, matchingRates) {
  const box = el("section", { class: "stats-block sched-coverage", "aria-label": "Fee schedule jurisdictions" });
  box.append(el("h3", { class: "section-label", text: "Jurisdictions" }), el("p", {class:"muted",text:"Loading jurisdiction roster…"}));
  rosterSource(ctx).then(d => {
    if (!box.isConnected) return;
    const today = new Intl.DateTimeFormat("sv-SE", {timeZone:"America/Los_Angeles"}).format(new Date());
    const fallback = [...data.built.byName.values()].map(a => ({name:a.name,county:a.county,type:a.entityType,cls:scheduleEntityClass(a.entityType)}));
    const confirmations = d?.agencies ? data.confirmations : null;
    const {fy, records, extra} = scheduleCoverage(d?.agencies || fallback, data.built.rows, today, confirmations);
    const confirmationsUnavailable = confirmations === null;
    const currentPrefix = confirmationsUnavailable ? "At least " : "";
    const all = [...records, ...extra];
    const unmatched = new Set(extra);
    const published = new Map();
    for (const r of matchingRates) published.set(r.agency, (published.get(r.agency) || 0) + 1);
    const hasFeeFilter = Boolean(selection.compare || selection.fy || selection.scope || selection.basis || selection.type || selection.purpose || selection.category || selection.status);
    const terms = selection.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const subtypeRows = all.filter(a => (scheduleEntityMatches(selection.entity,a.type,classFor(a))
      || [...(a.sourceEntityTypes || [])].some(type => scheduleEntityMatches(selection.entity,type,classFor(a))))
      && (!selection.county || splitChoice(selection.county).some(c => c === (a.county || NONE)))
      && (!selection.agencies || splitChoice(selection.agencies).some(n => n === a.name || a.publishers.has(n)))
      && (!districtFilterOn(ctx) || !ctx.rowPassesDistricts || ctx.rowPassesDistricts(a.name,{type:a.type,county:a.county})));
    const withMatches = new Map(subtypeRows.map(a => [a, [...a.publishers].reduce((n,p) => n + (published.get(p) || 0),0)]));
    const selected = subtypeRows.filter(a => {
      const match = withMatches.get(a);
      const identity = [a.name, a.county, typeName(a.type), ...(a.names || []), ...a.publishers].join(" ").toLowerCase();
      if (terms.length && !match && !terms.every(t => identity.includes(t))) return false;
      return !selection.roster ||
        (selection.roster === "matches" && match > 0) ||
        selection.roster === scheduleCoverageStatus(a) ||
        (selection.roster === "statement" && a.scheduleStatements?.length > 0);
    });
    const groupCounts = [...SCHEDULE_ENTITY_GROUPS].map(([key,label]) => {
      const group = records.filter(a => classFor(a) === key);
      return [key,label,group.length,group.filter(a => a.rates).length,group.filter(a => a.dated).length];
    }).filter(r => r[2] > 0);
    const status = el("select",{id:"sched-roster-status","aria-label":"Schedule evidence",
      onchange:e=>change(ctx,{roster:e.currentTarget.value})},
      [...ROSTER_STATUS].map(([value,text])=>el("option",{value,text,selected:value===selection.roster})));
    const picker = el("details", {class:"schedules-column-menu"});
    const controls = el("div",{class:"toolbar"}, chip("Evidence",status),picker);
    const body = el("tbody");
    const head = el("thead");
    const listTable = el("div", {class:"table-scroll sched-roster-table", id:"schedule-coverage-jurisdictions",
      tabindex:"0", role:"region", "aria-label":"Jurisdiction results"},
      el("table", {class:"grid cov-grid"}, head, body));
    const results = el("span",{class:"count",role:"status"});
    const more = el("button",{type:"button",class:"btn","aria-controls":listTable.id});
    const every = el("button",{type:"button",class:"btn","aria-controls":listTable.id});
    const less = el("button",{type:"button",class:"btn",text:"Show first 50","aria-controls":listTable.id});
    const actions = el("div",{class:"pager sched-cov-actions"},more,every,less);
    const rowCell = (k, label, a) => {
      const value = rosterColumns.find(([name]) => name === k)[2](a);
      const numeric = !["county", "type", "latest", "status"].includes(k);
      const txt = numeric ? (confirmationsUnavailable && ["current","currentPrograms"].includes(k) ? (value ? "≥"+fmtInt(value) : "Unavailable") : (value ? fmtInt(value) : "—")) : value;
      const evidenceCounts = programEvidenceCounts(a);
      const labelEvidence = k==="programs" && evidenceCounts.labels ? el("details", {class:"sched-roster-program-evidence"},
        el("summary", {text:"Evidence by label"}),
        el("ul", {}, [...a.programEvidence.values()].sort((x,y)=>x.label.localeCompare(y.label)).map(p=>el("li", {text:[p.label,purposeLabel(p.purpose),count(p.rows,"row","rows"),p.currentRates?count(p.currentRates,"current rate cell","current rate cells"):(confirmationsUnavailable?"Current-rate listing unavailable":"No current rate established"),p.unpricedMethods?count(p.unpricedMethods,"unpriced method","unpriced methods"):"",p.parklandFactors?count(p.parklandFactors,"area factor","area factors"):""].filter(Boolean).join(" · ")})))) : null;
      const currentSources = k==="status" ? [...(a.confirmations?.entries() || [])].map(([key,c]) => el("div", {class:"schedule-listing"},
        el("a", {href:c.url, target:"_blank", rel:"noopener noreferrer",text:(a.reportedConfirmations?.has(key) ? "Reported rate in current issuer listing" : c.dated_listing ? "Dated schedule" : "Listed as current") + " · " + c.observed_date, title:c.heading}))) : [];
      const recheckSources = k==="status" ? [...(a.recheckListings?.values() || [])].map(c => el("div", {class:"schedule-listing"},
        el("a", {href:c.url, target:"_blank", rel:"noopener noreferrer",text:"Previously confirmed · " + c.observed_date, title:c.heading}),
        el("span", {class:"muted", text:" · Observation through " + c.valid_through + "; rate validity not determined"}))) : [];
      return el("td", {class:numeric?"num":null, "data-heading":label},
        el("span",{text:txt || "—"}),
        labelEvidence,
        k==="status" && (hasFeeFilter || terms.length) && a.rates && !withMatches.get(a) ? el("div",{class:"muted",text:"No rates match the filters"}) : null,
        currentSources, recheckSources,
        k==="status" ? (a.scheduleStatements || []).map(note => el("div", {}, el("a", {href:note.url, target:"_blank", rel:"noopener noreferrer", text:note.label,title:note.detail}))) : []);
    };
    let cols=visibleRosterColumns();
    const rosterChecks = new Map();
    const changeCols = next => {
      cols = next;
      putRosterColumns(cols);
      for (const [key, input] of rosterChecks) input.checked = cols.includes(key);
      draw();
    };
    picker.append(el("summary", {class:"btn", text:"Columns", "aria-label":"Jurisdiction columns"}),
      el("div", {class:"sched-column-options"},
        rosterColumns.map(([k, label]) => {
          const input = el("input", {type:"checkbox", value:k, checked:cols.includes(k),
            onchange:e => changeCols(e.target.checked ? [...cols, k] : cols.filter(x => x !== k))});
          rosterChecks.set(k, input);
          return el("label", {class:"cf-row"}, input, el("span", {text:label}));
        }),
        el("button", {class:"btn", type:"button", text:"Reset columns", onclick:() => changeCols([...defaultRosterColumns])})));
    function header(k,label) {
      const active=(selection.rsort || "name")===k, desc=selection.rdir==="desc";
      return el("th",{scope:"col",class:"sortable" + (active ? " sort-" + (desc?"desc":"asc") : ""),"aria-sort":active?(desc?"descending":"ascending"):"none"},
        el("button",{class:"th-btn",type:"button",text:label,onclick:()=>change(ctx,{rsort:k,rdir:active&&!desc?"desc":"asc"})}));
    }
    function draw() {
      const keys=rosterColumns.filter(([k])=>cols.includes(k));
      const sort=selection.rsort==="name"||cols.includes(selection.rsort)?selection.rsort:"name";
      const sorted=sortRosterRows(selected,sort,selection.rdir);
      const shown=Math.min(rosterLimit,sorted.length);
      const unlinked=sorted.filter(a=>unmatched.has(a)).length, roster=sorted.length-unlinked;
      results.textContent=sorted.length ? "Showing " + fmtInt(shown) + " of " +
        count(roster,"roster jurisdiction","roster jurisdictions") + (unlinked ? " + " + count(unlinked,"unlinked publisher","unlinked publishers") : "") : "No matching jurisdictions";
      more.textContent="Show " + fmtInt(Math.min(50,sorted.length-shown)) + " more";
      every.textContent="Show all " + fmtInt(sorted.length);
      more.hidden=every.hidden=shown===sorted.length;
      less.hidden=shown<=50;
      head.replaceChildren(el("tr",{},header("name","Jurisdiction"),keys.map(([k,label])=>header(k,label))));
      const fragment=document.createDocumentFragment();
      if (!shown) fragment.append(el("tr",{class:"empty-row"},el("td",{colspan:keys.length+1,text:"No jurisdictions match these filters."})));
      for (const a of sorted.slice(0,shown)) {
        const pubs=[...a.publishers].sort();
        const primary=pubs[0] || a.name;
        fragment.append(el("tr",{},el("th",{scope:"row",class:"sched-roster-name"},
          agencyLink(primary,ctx), unmatched.has(a) ? el("div",{class:"muted",text:"Unlinked schedule publisher"}) : null, pubs.slice(1).map(n=>el("div",{},agencyLink(n,ctx))),
          !cols.includes("status") && !a.rates ? el("div",{class:"muted",text:statusText(a)}) : null),
          keys.map(([k,label])=>rowCell(k,label,a))));
      }
      body.replaceChildren(fragment);
    }
    more.onclick=()=>{rosterLimit+=50;draw(); if(more.hidden)listTable.focus();};
    every.onclick=()=>{rosterLimit=Infinity;draw();listTable.focus();};
    less.onclick=()=>{rosterLimit=50;draw();listTable.focus();};
    const badges = el("div",{class:"toolbar sched-roster-scope"},
      el("button",{type:"button",class:"btn","aria-pressed":String(!selection.entity),text:"All types ("+fmtInt(records.length)+")",onclick:()=>change(ctx,{entity:""})}),
      groupCounts.map(([key,label,n,r,c])=>el("button",{type:"button",class:"btn",
        text:label+" ("+fmtInt(n)+")","aria-pressed":String(selection.entity===key),
        title:fmtInt(r)+" with adopted or reported rates · "+currentPrefix+fmtInt(c)+" with current evidence",
        onclick:()=>change(ctx,{entity:key})})),
      el("button",{type:"button",class:"btn","aria-pressed":String(selection.entity==="municipal:city"),
        text:"Cities ("+fmtInt(records.filter(a=>a.type==="city").length)+")",onclick:()=>change(ctx,{entity:"municipal:city"})}));
    box.replaceChildren(el("h3",{class:"section-label",text:"Jurisdictions"}),badges,controls,
      el("div",{class:"result-bar"},results,el("span",{class:"muted",text:"FY " + fy + "–" + String(fy + 1).slice(-2) + " · " +
        count(subtypeRows.filter(a=>a.rates).length,"with an adopted or reported rate","with adopted or reported rates") + " · " + currentPrefix + fmtInt(subtypeRows.filter(a=>a.dated).length) + " with current evidence · " + (confirmationsUnavailable ? "Previous confirmation status unavailable" : fmtInt(subtypeRows.filter(a=>scheduleCoverageStatus(a)==="recheck").length) + " previously confirmed; needs recheck")})),
      !d ? el("p",{class:"muted",text:"Coverage roster unavailable; listing schedule publishers only."}) : el("p",{class:"muted",text:"Counts are for all periods and filters do not certify a whole program. Program labels distinguish printed name, purpose and fee type; one label can contain many rates or only methods. The current-rate column counts verified adopted rates with dated evidence and reported numeric rates confirmed by exact current issuer listings. It does not establish adoption of reported rates or full program coverage. An expired observation warrants rechecking the issuer, not treating the underlying fee as expired or zero. Missing evidence never means a zero fee."}),
      !d && data.confirmations !== null ? el("p",{class:"note",role:"status",text:"Current-rate listing confirmation requires the jurisdiction roster. Current counts are lower bounds."}) : null,
      d?.scheduleStatementsWarning ? el("p",{class:"note",text:d.scheduleStatementsWarning}) : null,
      listTable,actions);
    draw();
  }).catch(() => {
    if (box.isConnected) box.replaceChildren(el("h3",{class:"section-label",text:"Jurisdictions"}),
      el("p",{class:"muted",text:"Jurisdiction roster unavailable. Current counts and prices cannot use listing confirmation. Printed rates remain below."}));
  });
  return box;
}
