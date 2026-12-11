// Example developments: what three model homes pay in one agency's own
// development fees, from data/fee-schedule-examples.csv. Each line names the
// schedule row it applies (schedule_row_id) and how; each example has one
// total row with whether the agency's fees are complete and what is left
// out. Like a health plan's coverage examples: fixed cases, the same in every
// jurisdiction, so the totals compare. No DOM.

import { parseCsvObjects } from "./csv.js";
import { toCents } from "./funds.js";

export const EXAMPLES_PATH = "data/fee-schedule-examples.csv";

export const EXAMPLES = [
  { id: "detached_house", label: "Detached house", spec: "2,000 sq ft, 4 bedrooms, 5 homes per acre", sqft: 2000 },
  { id: "townhome", label: "Townhome", spec: "1,500 sq ft, 3 bedrooms, 20 homes per acre", sqft: 1500 },
  { id: "apartment", label: "Apartment", spec: "1,000 sq ft, 2 bedrooms, 50 homes per acre", sqft: 1000 },
];

// The statutory Level 1 school fee maximum (Ed. Code 17620; State Allocation
// Board, January 28, 2026). School districts charge it, not the agency.
export const SCHOOL_RATE = 5.38;

export function parseExamples(text) {
  const { rows } = parseCsvObjects(text);
  const byAgency = new Map();
  for (const r of rows) {
    if (!EXAMPLES.some((e) => e.id === r.example)) continue;
    const a = byAgency.get(r.agency) || new Map();
    byAgency.set(r.agency, a);
    const ex = a.get(r.example) || { lines: [], total: null, complete: false, notIncluded: [], scenario: "" };
    a.set(r.example, ex);
    if (r.row_type === "total") {
      // A blank total means the example could not be computed: no card, not $0.
      ex.total = r.total === "" || r.total == null || !Number.isFinite(Number(r.total)) ? null : Number(r.total);
      ex.complete = r.complete === "yes";
      ex.notIncluded = splitOutsideParens(r.not_included);
      ex.scenario = r.scenario || "";
    } else if (r.row_type === "line") {
      ex.lines.push({ program: r.fee_program, rowId: r.schedule_row_id, amount: r.amount === "" ? null : Number(r.amount), how: r.how, inputs: r.inputs, note: r.note });
    }
  }
  return byAgency;
}

// Apply the selection to computed charges, never to the raw schedule rates.
// Without a selection, keep the published total and all of its source notes.
export function filterExample(example, includedIds) {
  if (!example || !includedIds) return example;
  const lines = example.lines.filter((line) => includedIds.has(line.rowId));
  let cents = null;
  for (const line of lines) {
    const amount = toCents(line.amount);
    if (amount != null) cents = (cents ?? 0) + amount;
  }
  return { ...example, lines, total: cents == null ? null : cents / 100, notIncluded: [] };
}

export const money = (n) => (n == null || !Number.isFinite(n) ? "" : `$${Math.round(n).toLocaleString("en-US")}`);
export const schoolFee = (example) => example.sqft * SCHOOL_RATE;

// Split a "; " joined list, but never inside parentheses: an item's own
// explanation may hold a "; ".
export function splitOutsideParens(text) {
  const out = [];
  let depth = 0;
  let cur = "";
  const s = String(text || "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "(") depth++;
    else if (c === ")") depth = Math.max(0, depth - 1);
    if (depth === 0 && c === ";" && s[i + 1] === " ") { out.push(cur); cur = ""; i++; continue; }
    cur += c;
  }
  out.push(cur);
  return out.map((t) => t.trim()).filter(Boolean);
}
