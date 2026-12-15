// Fees charged per permit on a jurisdiction's page: data/fees-charged-per-permit.csv, the fees
// each permit was charged in the spreadsheets an agency sent in reply to a Public Records Act
// request, added up per permit, then the median and spread by year and type of development.
// Loaded the first time a page that could show it opens; a release without the file shows nothing.

import { el } from "./dom.js";
import { parseCsvObjects } from "./csv.js";
import { fmtSum, fmtFy, fmtInt } from "./model.js";

export const PERMITS_PATH = "data/fees-charged-per-permit.csv";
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
      fy: r.fiscal_year, dateBasis: r.date_basis, dateField: r.date_field, type: r.development_type, measure: r.measure, permits: Number(r.permits),
      median: Number(r.median_usd), p25: Number(r.p25_usd), p75: Number(r.p75_usd),
      min: Number(r.min_usd), max: Number(r.max_usd), covers: r.fees_counted,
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

const span = (a, b) => (Math.round(a) === Math.round(b) ? fmtSum(a) : `${fmtSum(a)} to ${fmtSum(b)}`);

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
  const draw = () => box.replaceChildren(...sections(data.get(entity.name) || []));
  if (data) {
    draw();
    return;
  }
  load(ctx).then(() => {
    if (box.isConnected) draw();
  }).catch((err) => {
    if (box.isConnected) box.replaceChildren(el("p", { class: "muted", text: `Failed to load fees charged per permit: ${err.message}` }));
  });
}

function sections(rows) {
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
    el("h3", { class: "section-label", text: "Fees charged per permit" }),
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
