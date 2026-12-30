// A row compares one assessor, one home and one set of project assumptions.
// Published rates are inputs. Only reviewed, calculated charges can be summed.

import { EXAMPLES } from "./schedule-examples.js";
import { acreageRate, matchesProgramAuthority, scheduleEntityClass, scheduleYearEvidence, isNativeSchedule, nativeScheduleBinding } from "./schedules.js";

export const BASIS = { base: "Area-wide base", range: "Range midpoint", scenario: "Specific scenario" };
export const ISSUERS = { city: "City", county: "County", combined: "City and county", school: "School district", special: "Special district", joint: "Joint powers authority" };
export function projectIssuer(type) {
  if (type === "city" || type === "town") return "city";
  if (type === "county") return "county";
  if (type === "city_and_county") return "combined";
  if (type === "joint_powers_authority") return "joint";
  const cls = scheduleEntityClass(type);
  return cls === "school" || cls === "special" ? cls : "";
}
const sum = (vs) => vs.reduce((s, x) => s + x, 0);
const nonnegative = (x) => Number.isSafeInteger(x) && x >= 0;
const unique = (xs) => [...new Set(xs.filter(Boolean))];
// Inputs are dollar amounts calculated to cents by the issuer-specific
// examples. Reject imprecise costs rather than rounding bad input to zero.
function toCents(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const n = Math.round(100 * value);
  return nonnegative(n) && n / 100 === value ? n : null;
}
// A range represents alternative locations in the same documented schedule,
// not a mix of fee vintages. A named role replacement is checked separately.
// A printed edition can be the only vintage evidence when the source does
// not give an exact effective day. Do not collapse distinct printed periods.
const vintage = r => [r.source_id, r.source_sha256, r.effective_date || "", r.end_date || "", r.date_as_printed || "", r.rate_status];
const signature = list => JSON.stringify(list.map(r=>JSON.stringify([r.fee_program,r.purpose_category,...vintage(r)])).sort());

// The examples pipeline uses these exact labels for uncomplicated arithmetic.
// Validate only those declared calculations; other reviewed formulas (caps,
// shares, meters, credits) need their own source-bound assumptions.
function simpleChargeCents(how, r, model) {
  const one = ["rate per dwelling unit", "rate × 1 dwelling"];
  const sqft = ["rate x unit sq ft", "rate per square foot"];
  const perThousand = how === "rate x unit sq ft / 1,000";
  const units = one.includes(how) ? 1 : sqft.includes(how) || perThousand ? model.sqft : null;
  if (units === null) return undefined;
  if (!Number.isSafeInteger(units) || units < 0) return null;
  // A blank basis may be corroborated in the reviewed line note; a known
  // incompatible basis cannot be converted by relabeling the calculation.
  // One EDU or other printed unit per home still requires its documented note.
  const allowed = one.includes(how) ? ["per_dwelling_unit", "per_edu", "per_other_unit"]
    : perThousand ? ["per_other_unit"] : ["per_square_foot"];
  if (r.basis && !allowed.includes(r.basis)) return null;
  const raw = String(r.rate);
  const match = /^(\d+)(?:\.(\d+))?$/.exec(raw);
  if (!match || raw.length > 100) return null;
  const decimal = match[2] || "";
  const numerator = BigInt(match[1]+decimal)*BigInt(units)*100n;
  const denominator = 10n**BigInt(decimal.length)*(perThousand ? 1000n : 1n);
  const cents = (numerator*2n + denominator)/(denominator*2n);
  return cents <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(cents) : null;
}
// Classification is an input to a sample, not a legal conclusion. Expose
// omitted or conditional assumptions without changing source rows or prices.
export function townhomeScope(name, model, example, pricedRows) {
  if (model?.id !== "townhome") return "";
  const selected = new Map(pricedRows.map(r => [r.schedule_row_id,r]));
  const exact = (id, source, sha) => {
    const r = selected.get(id);
    return r?.source_id === source && r?.source_sha256 === sha;
  };
  if (name === "Orange Unified" && exact("orange-usd-16e3bd3c-p2-s001","orange-usd-16e3bd3c0e01","16e3bd3c0e01a58d02fddd25b171342ba981c779f09f32ed1bdebfc0f0faee9d"))
    return "Conditional: Single Family rate used ($4.67/sq ft); the district prints a different Multi Family rate ($5.17/sq ft). Townhome classification not established.";
  if (name === "City of Redwood City") {
    const src = "redwood-city-7805c84fc46a", sha = "7805c84fc46af102eb27f8773a2fd52fbc995346d5c0f3637c7eda4b8e766605";
    const water = exact("redwood-city-p17-001",src,sha);
    if (water || exact("redwood-city-p14-001",src,sha) || exact("redwood-city-p22-001",src,sha))
      return "Conditional: assumes single-family classification" + (water ? " and one ¾-inch water meter per home" : "") + "; the printed multifamily rates differ. Verify local classification.";
  }
  if (name === "City of Calistoga") {
    const src = "calistoga-0ea147736fe7", sha = "0ea147736fe75ab37bff30f5f00241dfe14027e85c3e7e85df4a0e8f0dc028b1";
    const factors = ["calistoga-0ea14773-p32-032","calistoga-0ea14773-p36-033"].some(id => exact(id,src,sha));
    if (factors || ["calistoga-0ea14773-p6-s001","calistoga-0ea14773-p9-001","calistoga-0ea14773-p12-009","calistoga-0ea14773-p18-019","calistoga-0ea14773-p24-s009"].some(id => exact(id,src,sha)))
      return "Conditional: single-family fallback" + (factors ? " and single-family utility demand factors" : "") + "; townhome classification not established.";
  }
  const labels = { residential_single_family:"single-family", residential_multifamily:"multifamily", residential_unspecified:"residential (unspecified)" };
  const label = Object.hasOwn(labels,example?.townhomeClass) ? labels[example.townhomeClass] : "";
  return label ? "Scenario uses " + label + " classification; verify local applicability." :
    "Townhome classification not recorded; verify the printed land-use and applicability conditions.";
}

export function priceProject(name, model, example, rates, { selected, current, today, nativeSources, currentEvidenceUnavailable = false } = {}) {
  if (!example || !model || !name || example.totalCount !== 1 || !nonnegative(toCents(example.total))) return null;
  const { basis, lines } = example;
  if (!Object.hasOwn(BASIS, basis) || !Array.isArray(lines) ||
      lines.some(l => !l || (l.amount != null && (!l.program || rates.get(l.rowId)?.fee_program !== l.program)))) return null;
  // Compatibility hold until the corrected examples release arrives. The legacy
  // Hesperia FY2025–26 single-family subtotal used as generic townhome price
  // is not classification evidence (City 2026-12-15 packet, Table 4, p.185:
  // attached/multifamily is a different rate). The exact old group only is held.
  // Reviewed future scenarios have explicit cases; never rewrite source rows here.
  if (name === "City of Hesperia" && model.id === "townhome" && example.cases === undefined) {
    const legacyIds = [1,6,11,16,21,26,31].map(n=>"hesperia-c440b65f-p18-s"+String(n).padStart(3,"0"));
    const priced = lines.filter(l=>l.amount != null);
    if (priced.length === legacyIds.length && legacyIds.every(id=>priced.some(l=>l.rowId===id) &&
        rates.get(id)?.source_id === "hesperia-c440b65fb3c4" &&
        rates.get(id)?.source_sha256 === "c440b65fb3c4f992db80637ee958dbc433b5ce788ac12288ee137e8013957133")) return null;
  }
  const primary = lines.filter(l => l.amount != null).map(l => {
    const cents = toCents(l.amount);
    const expected = simpleChargeCents(l.how, rates.get(l.rowId), model);
    return {rowId:l.rowId, cents:expected === undefined || expected === cents ? cents : null,
      how:[l.how, l.inputs, l.note].filter(Boolean).join(" · ")};
  });
  if (!primary.length || primary.some(l => !nonnegative(l.cents)) ||
      sum(primary.map(l => l.cents)) !== toCents(example.total)) return null;
  const reference = new Map(primary.map(l => [l.rowId, l.cents]));
  if (reference.size !== primary.length) return null;
  const scenarios = example.cases === undefined ? [{label:BASIS[basis], lines:primary}] : example.cases;
  if (!Array.isArray(scenarios) || (basis === "range" ? scenarios.length < 2 : scenarios.length !== 1)) return null;
  const labels = new Set(), parts = [], all = new Map();
  let reduced = false, county, type, intact, subset;
  const initialRates = new Map();
  for (const [index, scenario] of scenarios.entries()) {
    if (!scenario || typeof scenario.label !== "string" || !scenario.label.trim() || labels.has(scenario.label) ||
        !Array.isArray(scenario.lines) || !scenario.lines.length ||
        (!index && scenario.lines.length !== reference.size)) return null;
    labels.add(scenario.label);
    const seen = new Set(), entries = [], original = [], kept = [], replacements = new Set();
    for (const line of scenario.lines) {
      if (!line || typeof line.rowId !== "string" || !line.rowId || !nonnegative(line.cents) ||
          typeof line.how !== "string" || !line.how.trim() || seen.has(line.rowId) ||
          (!index && reference.get(line.rowId) !== line.cents)) return null;
      const r = rates.get(line.rowId);
      if (!r || r.schedule_row_id !== line.rowId || r.agency !== name || !matchesProgramAuthority(r) ||
          !projectIssuer(r.entity_type) || r.review_status !== "verified" ||
          !["reported", "adopted"].includes(r.rate_status) || r.rate == null || String(r.rate).trim() === "" ||
          !Number.isFinite(Number(r.rate)) || Number(r.rate)<0 || acreageRate(r) || !r.source_id || !r.source_sha256 ||
          !r.fee_program || !r.purpose_category ||
          (isNativeSchedule(r) ? (!!r.physical_pdf_page || !!r.printed_page || !nativeSources || !nativeScheduleBinding(r,nativeSources)) :
            (!Number.isSafeInteger(Number(r.physical_pdf_page)) || !(Number(r.physical_pdf_page) >= 1))) ||
          !/^[a-f0-9]{64}$/.test(r.source_sha256) || (today && r.effective_date > today)) return null;
      if (county === undefined) { county = r.county || ""; type = r.entity_type; }
      if (county !== (r.county || "") || type !== r.entity_type) return null;
      seen.add(line.rowId);
      if (!index) initialRates.set(line.rowId,r);
      let role = r;
      if (Object.hasOwn(line,"insteadOf") || Object.hasOwn(line,"additionalTo")) {
        // A named geographic replacement or surcharge must point at
        // the reviewed primary cell in the very same publisher document.
        const add=Object.hasOwn(line,"additionalTo");
        const key=add ? line.additionalTo : line.insteadOf;
        const first=initialRates.get(key);
        if (!index || (add && Object.hasOwn(line,"insteadOf")) || !first || first===r ||
            JSON.stringify(vintage(first))!==JSON.stringify(vintage(r)) ||
            reference.has(line.rowId) || first.fee_program===r.fee_program) return null;
        if (add) {
          if (!scenario.lines.some(l=>l?.rowId===key && l.cents===reference.get(key))) return null;
          role=null;
        } else {
          if (first.purpose_category!==r.purpose_category || replacements.has(key) ||
              scenario.lines.some(l=>l?.rowId===key)) return null;
          replacements.add(key);
          role=first;
        }
      }
      if (role) original.push(role);
      if (selected && !selected.has(line.rowId)) { reduced = true; continue; }
      if (role) kept.push(role);
      entries.push({ ...line, rate:r });
      all.set(line.rowId, r);
    }
    // A filter can remove a whole location. A single surviving price is
    // neither an area-wide amount nor proof of zero in the other location.
    if (!entries.length || !kept.length) return null;
    if (index === 0) { intact=signature(original); subset=signature(kept); }
    if (signature(original)!==intact || signature(kept)!==subset) return null;
    const cents = sum(entries.map(l => l.cents));
    if (!nonnegative(cents)) return null;
    parts.push({ label:scenario.label, lines:entries, cents });
  }
  const values = parts.map(s => s.cents);
  const low = Math.min(...values), high = Math.max(...values);
  if (!nonnegative(low + high)) return null;
  const anchor = (low + high) / 2;
  const rows = [...all.values()];
  const complete = example.complete && !reduced && !lines.some(l => l.amount == null);
  const periods = unique(rows.flatMap(r => scheduleYearEvidence(r)).concat(example.documentedPeriod)).sort();
  const start = today && Number(today.slice(0,4)) - Number(today.slice(5,7) < "07");
  const fy = start && start + "-" + String(start+1).slice(-2);
  const dated = r => current ? current.has(r.schedule_row_id) : (r.rate_status === "adopted" && !!fy &&
    scheduleYearEvidence(r).includes(fy)) || (!!fy && example.documentedPeriod === fy);
  const freshness = rows.some(r => today && r.end_date && r.end_date < today) ? "ended"
    : rows.every(dated) ? "current" : currentEvidenceUnavailable ? "unknown" : "other";
  return {
    name, model, type, county, issuer:projectIssuer(type), basis, complete, reduced, freshness,
    example, scenarios:parts, low, high, anchor, periods, rows,
    townhomeScope:townhomeScope(name,model,example,rows),
    programs:unique(rows.map(r => r.fee_program)), categories:unique(rows.map(r => r.fee_category || r.purpose_category)).sort(),
    sources:unique(rows.map(r => r.source_id)), count:parts[0].lines.length,
  };
}
export function priceProjects(examples, rates, options) {
  const priced = [], held = [];
  for (const [name, cases] of examples) {
    for (const model of EXAMPLES) {
      const example = cases.get(model.id);
      if (!example) continue;
      const project = priceProject(name, model, example, rates, options);
      if (project) priced.push(project);
      else held.push({name, model});
    }
  }
  return { priced, held };
}

// Sum in half-cents to keep both the original charges and midpoints exact.
// Conversion to dollars and display rounding happen only at output.
export function describe(values) {
  const cents = values.filter(x => Number.isFinite(x) && nonnegative(2*x)).sort((a,b) => a-b);
  const n = cents.length;
  if (!n) return {n:0, min:null, max:null, mean:null, median:null};
  const twice = sum(cents.map(x => 2*x));
  if (!nonnegative(twice)) throw new RangeError("Sample exceeds exact arithmetic limits.");
  return { n, min:cents[0], max:cents[n-1], mean:twice / (2*n),
    median:(cents[(n-1)>>1] + cents[n>>1]) / 2 };
}
// An express zero for a single program can be compared in that program
// only. No other program becomes free by omission.
export const eligibleSubtotal = (p, specificProgram) =>
  p.high > 0 || p.complete || (Boolean(specificProgram) && p.categories.length === 1);

export const countyAllowed = (p) => Boolean(p.county) && !/[,;/]|\s&\s/.test(p.county) &&
  !["county", "combined"].includes(p.issuer);
export function projectBenchmarks(targets, universe, {area = "state", statistic = "median", selected = () => false, match = "all"} = {}) {
  const groups = new Map();
  for (const p of area === "visible" ? targets : universe) {
    if (area === "custom" && !selected(p)) continue;
    if (!["state", "county", "visible", "custom"].includes(area)) continue;
    if (area === "county" && !countyAllowed(p)) continue;
    const key = groupKey(p, area, match);
    const onePerAgency = groups.get(key) || new Map();
    if (onePerAgency.has(p.name)) throw new Error("Duplicate project in benchmark.");
    onePerAgency.set(p.name, p);
    groups.set(key,onePerAgency);
  }
  const stats = new Map();
  for (const [key, group] of groups) {
    const members = [...group.values()];
    stats.set(key,{ ...describe(members.map(p => p.anchor)), members,
      partial:members.filter(p => !p.complete).length, older:members.filter(p => p.freshness !== "current").length });
  }
  return targets.map(p => {
    const allowed = area !== "county" || countyAllowed(p);
    const peer = (allowed && stats.get(groupKey(p,area,match))) || { ...describe([]), members:[], partial:0, older:0 };
    const onlySelf = peer.n === 1 && peer.members[0].name === p.name;
    const reference = statistic === "mean" ? peer.mean : peer.median;
    const benchmark = onlySelf ? null : reference;
    const ratio = benchmark > 0 ? p.anchor / benchmark : null;
    return { ...p, peer, benchmark, ratio, difference:benchmark == null ? null : p.anchor - benchmark,
      reason:!allowed ? "No county comparison" : !peer.n ? "No matching peers" :
        onlySelf ? "Only this agency" : !benchmark ? "Zero benchmark" : "" };
  });
}
function groupKey(p, area, match) {
  return JSON.stringify([p.model.id, p.issuer, area === "county" ? p.county : "",
    match === "categories" ? [...new Set(p.categories)].sort() : []]);
}
export function sortProjects(rows, read, dir) {
  const compare = new Intl.Collator("en", {sensitivity:"base", numeric:true});
  const empty = x => x == null || x === "" || (typeof x === "number" && !Number.isFinite(x));
  return [...rows].sort((a,b) => {
    const x = read(a), y = read(b);
    if (empty(x) !== empty(y)) return empty(x) ? 1 : -1;
    const c = empty(x) ? 0 : typeof x === "number" && typeof y === "number" ? x-y : compare.compare(x,y);
    return (dir === "desc" ? -c : c) || compare.compare(a.name,b.name) || compare.compare(a.model.id,b.model.id);
  });
}
