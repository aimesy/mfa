// Stats distributions of printed monetary figures, and separate permit-charge totals.
import { el } from "./dom.js";
import { choiceBoxButton } from "./filter-box.js";
import { basisLabel, grossNetLabel, fmtFy, fmtInt, humanize, entityTypeLabel, scopeLabel, scopeKey } from "./model.js";

const COLLATE = new Intl.Collator("en-US", { numeric: true, sensitivity: "base" });
const USD = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const FY = /^(\d{4})-(\d{2})$/;
const period = (v) => {
  const m = FY.exec(String(v || ""));
  return m && (+m[1] + 1) % 100 === +m[2] ? m[0] : "";
};
const amount = (x) => Number.isFinite(x) ? USD.format(x / 100) : "\u2014";
const measureName = (key) => humanize(key) || "Measure not recorded";
const jurisdiction = (f) => String(f.entity || f.primary?.receiving_entity || "");
const moneyCents = (v) => typeof v === "number" && Number.isFinite(v) &&
  Number.isSafeInteger(Math.round(v * 100)) ? Math.round(v * 100) : null;

function eligible(figs) {
  // A unique primary printed figure, not a secondary restatement. A malformed
  // repeated ID is omitted rather than selecting whichever copy arrived first.
  const n = new Map();
  for (const f of figs) if (f.id) n.set(f.id, (n.get(f.id) || 0) + 1);
  return figs.filter(f => f.primary?._primary === true && n.get(f.id) === 1 &&
    f.primary.measure && period(f.fy));
}

export function getSummaryMeasures(figs) {
  return [...new Set(eligible(figs).map(f => f.primary.measure))]
    .sort((a, b) => a === "total_fees_collected" ? -1 : b === "total_fees_collected" ? 1 : COLLATE.compare(a, b));
}

function statistics(values) {
  const cents = values.filter(Number.isSafeInteger).sort((a, b) => a - b);
  const n = cents.length;
  const sum = cents.reduce((a, b) => a + b, 0);
  return {
    n, missing: values.length - n, printedZero: cents.filter(x => x === 0).length,
    mean: n && Number.isSafeInteger(sum) ? sum / n : null,
    median: !n ? null : n % 2 ? cents[(n - 1) / 2] : cents[n / 2 - 1] / 2 + cents[n / 2] / 2,
    min: cents[0] ?? null, max: cents[n - 1] ?? null,
  };
}

const GROUPS = new Map([
  ["type", ["Entity type", f => entityTypeLabel(f.primary.entity_type) || "Not recorded"]],
  ["scope", ["Land use", f => scopeLabel(f.primary.land_use_scope)]],
  ["program", ["Fee program as printed", f => f.program || "Not recorded"]],
]);

export function figureDistributions(figs, measure, group = "type") {
  const dimension = (GROUPS.get(group) || GROUPS.get("type"))[1];
  const groups = new Map();
  for (const f of eligible(figs)) {
    const p = f.primary;
    if (p.measure !== measure) continue;
    const basis = basisLabel(p.accounting_basis_source_read) || "Not stated";
    const gross = grossNetLabel(p.gross_or_net_source_read) || "Not stated";
    const dim = dimension(f);
    const id = JSON.stringify([f.fy, dim, basis, gross]);
    if (!groups.has(id)) groups.set(id, { id, fy: f.fy, dim, basis, gross, values: [], entities: new Set() });
    const row = groups.get(id);
    row.values.push(moneyCents(f.value));
    if (jurisdiction(f)) row.entities.add(jurisdiction(f));
  }
  return [...groups.values()].map(({values, entities, ...row}) => ({ ...row, ...statistics(values), agencies: entities.size }));
}

const AGGREGATE_WORDS = /\b(?:total|all fees|citywide|countywide|grand total|subtotal|cumulative|combined)\b/i;
// Reported collections sums only across distinct jurisdictions for the same
// specific program, year, land-use scope, exact accounting basis and gross/net
// source reading. No balance/interest/refund/expenditure sums. We use all figures
// to identify overlapping reports even when a UI filter hides a counterpart.
export function comparableCollectionRows(figs, overlapReference = figs, {keepUnstated=false}={}) {
  const canUse = f => (f.primary.measure === "total_fees_collected") && jurisdiction(f) &&
    String(f.program || "").trim() && !AGGREGATE_WORDS.test(f.program);
  const byKey = f => JSON.stringify([jurisdiction(f).toLowerCase(), f.fy, f.program.trim().toLowerCase()]);
  const n = new Map();
  for (const f of eligible(overlapReference)) if (canUse(f)) n.set(byKey(f), (n.get(byKey(f)) || 0) + 1);
  const rows = [];
  let excluded = 0;
  for (const f of eligible(figs)) {
    if (f.primary.measure !== "total_fees_collected") continue;
    const p = f.primary;
    const cents = moneyCents(f.value);
    const basisRaw = String(p.accounting_basis_source_read || "").trim();
    const grossRaw = String(p.gross_or_net_source_read || "").trim();
    // An explicitly undisclosed basis/net reading can be reported as such in
    // the lead table, never composited with known readings or carried forward.
    const knownBasis = /^(?:cash(?:_basis|_basis_stated_in_source|_basis_report_is_titled_cash_balances_and_activities)?|modified_cash|accrual(?:_basis)?|modified_accrual)$/.test(basisRaw);
    const knownGross = /^(?:gross(?:_no_refunds_stated|_refunds_reported_separately(?:_in_source)?|_before_dif_refunds_reimbursements_separate_column|_before_dif_credit_redemption_separate_column)?|net_of_refunds(?:_stated_in_source|_where_footnoted)?|net_refunds_included)$/.test(grossRaw);
    const unstated = /^(?:not_stated(?:_in_source|_for_this_fund)?)?$/;
    if (!canUse(f) || n.get(byKey(f)) !== 1 || cents == null ||
      !(knownBasis || (keepUnstated && unstated.test(basisRaw))) ||
      !(knownGross || (keepUnstated && unstated.test(grossRaw)))) { excluded++; continue; }
    rows.push({f,cents,basisRaw:knownBasis?basisRaw:"not_stated",grossRaw:knownGross?grossRaw:"not_stated",
      known:knownBasis&&knownGross});
  }
  return { excluded, rows };
}

export function reportedProgramTotals(figs, overlapReference = figs) {
  const { excluded, rows } = comparableCollectionRows(figs, overlapReference);
  const totals = new Map();
  for (const {f, cents, basisRaw, grossRaw} of rows) {
    const p = f.primary;
    const type = entityTypeLabel(p.entity_type) || "Not recorded";
    const scope = scopeLabel(p.land_use_scope);
    const basis = basisLabel(basisRaw);
    const gross = grossNetLabel(grossRaw);
    const dim = f.program.trim();
    const id = JSON.stringify([f.fy, dim, type, basisRaw, grossRaw, scopeKey(p.land_use_scope)]);
    if (!totals.has(id)) totals.set(id, { id, fy: f.fy, dim, type, scope, basis, gross, cents: [] });
    totals.get(id).cents.push(cents);
  }
  return { excluded, rows: [...totals.values()].map(({cents, ...row}) => {
    const sum = cents.reduce((a, b) => a + b, 0);
    return { ...row, ...statistics(cents), n: cents.length, sum: Number.isSafeInteger(sum) ? sum : null };
  }) };
}

export function compareSummaryRows(a, b, key, direction) {
  const av = a[key], bv = b[key];
  const aMissing = av == null || av === "", bMissing = bv == null || bv === "";
  if (aMissing !== bMissing) return aMissing ? 1 : -1;
  const raw = aMissing ? 0 : typeof av === "number" && typeof bv === "number" ? av - bv : COLLATE.compare(av, bv);
  return (direction === "descending" ? -raw : raw) || COLLATE.compare(a.id, b.id);
}

const NUMBER = (key, name) => [key, name, fmtInt, true];
const MONEY = (key, name) => [key, name, amount, true];
const WORD = (key, name, format = x => x) => [key, name, format, false];
const DISTS = [
  WORD("fy", "Fiscal year", fmtFy), WORD("dim", "Group"),
  WORD("basis", "Basis"), WORD("gross", "Gross/net"),
  NUMBER("agencies", "Jurisdictions"), NUMBER("n", "Figures with amounts"), NUMBER("missing", "Missing amounts"),
  NUMBER("printedZero", "Zero amounts"), MONEY("mean", "Mean / figure"), MONEY("median", "Median / figure"),
  MONEY("min", "Lowest"), MONEY("max", "Highest"),
];
const TOTALS = [
  WORD("fy", "Fiscal year", fmtFy), WORD("dim", "Fee program"), WORD("type", "Entity type"),
  WORD("scope", "Land use"), WORD("basis", "Basis"), WORD("gross", "Gross/net"),
  NUMBER("n", "Jurisdictions"), MONEY("sum", "Sum reported"), MONEY("mean", "Mean / jurisdiction"),
  MONEY("median", "Median / jurisdiction"),
];

const preferences = { measure: "", group: "type", distSort: ["fy", "descending"], totalSort: ["fy", "descending"] };

function sorterTable(columns, initial, label) {
  const table = el("table", { class: "grid", "aria-label": label });
  const body = el("tbody");
  const head = el("tr");
  table.append(el("thead", {}, head), body);
  let rows = [], shown = 50;
  const summary = el("p", { class: "muted", "aria-live": "polite" });
  const more = el("button", { type: "button", class: "btn", text: "Show 50 more", onclick: () => {
    shown += 50; refresh(); if (more.hidden) summary.focus();
  }});
  summary.tabIndex = -1;
  const heads = new Map();
  function refresh() {
    for (const [key, cell] of heads) {
      if (key === initial[0]) cell.setAttribute("aria-sort", initial[1]);
      else cell.removeAttribute("aria-sort");
    }
    const ordered = [...rows].sort((a, b) => compareSummaryRows(a, b, ...initial));
    const visible = ordered.slice(0, shown);
    body.replaceChildren(...visible.map(row => el("tr", {}, columns.map(([key, , format, num]) =>
      el("td", { class: num ? "num" : undefined, text: format(row[key]) || "\u2014" })))));
    if (!visible.length) body.append(el("tr", {}, el("td", { colspan: columns.length, text: "No comparable figures for this selection." })));
    summary.textContent = visible.length < ordered.length ? ("Showing " + fmtInt(visible.length) + " of " + fmtInt(ordered.length) + " groups")
      : (fmtInt(ordered.length) + (ordered.length === 1 ? " group" : " groups"));
    more.hidden = visible.length === ordered.length;
  }
  for (const [key, title, , num] of columns) {
    const cell = el("th", { scope: "col", class: num ? "num" : undefined }, el("button", {
      type: "button", class: "sort-btn", text: title, onclick: () => {
        if (initial[0] === key) initial[1] = initial[1] === "ascending" ? "descending" : "ascending";
        else { initial[0] = key; initial[1] = num ? "descending" : "ascending"; }
        refresh();
      },
    }));
    head.append(cell); heads.set(key, cell);
  }
  return { node: el("div", {}, summary, el("div", { class: "table-scroll" }, table), more),
    update(data) { rows = data; shown = 50; refresh(); } };
}

export function renderFeeSummaryTables(figs, { overlapReference = figs } = {}) {
  const measures = getSummaryMeasures(figs);
  const dist = sorterTable(DISTS, preferences.distSort, "Printed amount distributions");
  const total = sorterTable(TOTALS, preferences.totalSort, "Comparable reported fee collections");
  let measure = measures.includes(preferences.measure) ? preferences.measure : measures[0] || "";
  const picker = choiceBoxButton({key:"stats-measure",label:"Measure",
    options:measures.map(value=>({value,label:measureName(value)})),get:()=>measure,
    apply:value=>{preferences.measure=measure=value;update();}});
  const grouped = new Map([...GROUPS.entries()].map(([value,[name]])=>[value,
    el("button",{type:"button",class:"btn stats-group-btn",text:name,
      "aria-pressed":String(preferences.group===value),onclick:()=>{
        preferences.group=value;
        for (const [key,button] of grouped) button.setAttribute("aria-pressed",String(key===value));
        update();
      }})]));
  function update() {
    dist.update(figureDistributions(figs, measure, preferences.group));
  }
  update();
  const sums = reportedProgramTotals(figs, overlapReference);
  total.update(sums.rows);
  return el("div", {},
    el("section", { class: "stats-block" },
      el("h3", { class: "section-label", text: "Reported amounts: averages and spread" }),
      el("p", { class: "muted", text: "Each observation is one printed fiscal-year figure, not a permit or a jurisdiction total. Missing amounts are excluded from averages; zero amounts are included." }),
      el("div", { class: "filter-bar stats-controls" }, picker,
        el("div", { class:"stats-group-control",role:"group","aria-label":"Group by" },
          el("span",{class:"stats-group-label",text:"Group by"}), ...grouped.values())),
      dist.node),
    el("section", { class: "stats-block" },
      el("h3", { class: "section-label", text: "Comparable reported fee collections: sums" }),
      el("p", { class: "muted", text: "One comparable collection amount per jurisdiction in each program, fiscal year and reporting basis. These subtotals do not cover all jurisdictions and should not be added across rows. Not permit charges." }),
      el("p", { class: "muted", text: fmtInt(sums.excluded) + " collection figures excluded because they lacked a comparable basis, were totals, or overlapped another reported figure." }),
      total.node));
}
