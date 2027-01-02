// Fee schedules: the rates agencies print for new development, read from
// data/fee-schedules.csv. One row is one printed rate cell: the agency, the
// fee program, the land use and conditions it applies to, the basis it is
// charged on, and the document page that prints it. Rates are never added into collections
// or carried across rows; a cell the schedule leaves without an amount ("N/A",
// a footnote marker) keeps an empty rate and shows what is printed. No DOM.

import { parseCsvObjects } from "./csv.js";
import { NONE, matchesChoice, splitChoice, matchesLandUse, landUseParam } from "./model.js";
import { NAMESPACES, categoryLabel, categoryMatches, categoryRank, categoryTree } from "./taxonomy.js";

export const SCHEDULES_PATH = "data/fee-schedules.csv";

// Dated statements inform readers about applicability and source gaps only.
// They never create rate rows, set current-rate evidence, or mark zero fees.
export function attachScheduleStatements(roster, statements, sourceById) {
  const targets = new Map();
  for (const agency of roster) {
    const key = JSON.stringify([agency.name, agency.county]);
    if (targets.has(key)) targets.set(key, null);
    else targets.set(key, agency);
  }
  const accepted = [], seen = new Set();
  let rejected = 0;
  if (!Array.isArray(statements)) return {accepted, rejected: 1};
  for (const r of statements) {
    if (!r || !["agency", "county", "label", "detail", "checked", "url", "source_id", "source_sha256"]
        .every(k => typeof r[k] === "string" && r[k].trim())) { rejected++; continue; }
    const a = targets.get(JSON.stringify([r.agency, r.county]));
    const src = sourceById.get(r.source_id);
    let url;
    try { url = new URL(r.url); } catch { rejected++; continue; }
    if (!a || src?.source_sha256 !== r.source_sha256 || !/^[a-f0-9]{64}$/.test(r.source_sha256) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(r.checked) || url.protocol !== "https:" || url.username || url.password) {
      rejected++; continue;
    }
    const key = JSON.stringify([r.agency, r.county, r.source_id, r.label, r.detail]);
    if (seen.has(key)) continue;
    seen.add(key);
    accepted.push(r);
    (a.scheduleStatements ??= []).push(r);
  }
  return {accepted, rejected};
}

// Exact evidence-only native observations may be displayed on their own
// roster entry. Their source text is never read as a payable rate or zero.
export function attachNativeScheduleStatements(roster, sources) {
  const accepted = [], seen = new Set();
  let rejected = 0;
  for (const s of sources.values()) {
    for (const rec of s.records) {
      if (!Object.hasOwn(rec, "statement")) continue;
      const stmt = rec.statement;
      const a = stmt && roster.filter(r => r.name === stmt.agency && r.county === stmt.county && r.type === stmt.entity_type);
      if (rec.schedule_row_id || s.source_format !== "html" || !stmt || typeof stmt !== "object" ||
          Object.keys(stmt).sort().join("|") !== "agency|county|entity_type|observed_date" ||
          stmt.agency !== s.agency || !a || a.length !== 1 ||
          !/^\d{4}-\d{2}-\d{2}$/.test(stmt.observed_date || "") ||
          typeof rec.label !== "string" || !rec.label || typeof rec.raw_block_text !== "string" ||
          !rec.raw_block_text.includes(rec.raw_value)) { rejected++; continue; }
      const key = JSON.stringify([s.source_id, rec.source_native_locator]);
      if (seen.has(key)) { rejected++; continue; }
      seen.add(key);
      const row = {agency:stmt.agency, county:stmt.county, label:rec.label, detail:rec.raw_value,
        checked:stmt.observed_date, url:s.official_source_url, source_id:s.source_id, source_sha256:s.source_sha256,
        source_format:s.source_format, source_native_locator:rec.source_native_locator};
      (a[0].scheduleStatements ??= []).push(row);
      accepted.push(row);
    }
  }
  return {accepted, rejected};
}

export const SCHEDULE_COLUMNS = [
  "schedule_row_id", "agency", "agency_as_printed", "entity_type", "county", "fee_program",
  "normalized_fee_type", "purpose_category", "basis", "unit_as_printed", "unit_note_as_printed",
  "rate", "rate_as_printed", "land_use_class", "land_use_as_printed", "applicability_conditions",
  "footnote_as_printed", "rate_status", "effective_date", "end_date", "date_as_printed",
  "adopting_instrument", "local_authority", "fund", "statutory_authority", "authority_page",
  "table_as_printed", "source_id", "source_sha256", "official_source_url", "physical_pdf_page",
  "printed_page", "row_as_printed", "review_status",
];

// Published extensions are optional for older releases. Preserve the full
// CSV when exporting without making any additional field mandatory.
export const SCHEDULE_DETAIL_COLUMNS = [
  "tier_or_band", "methodology_formula", "nexus_study", "indexing_rule", "exemptions_credits",
  "subtotal_label", "subtotal_printed_usd", "subtotal_components",
];
export const SCHEDULE_OPTIONAL_COLUMNS = SCHEDULE_DETAIL_COLUMNS;
// The legacy PDF page column remains part of the CSV header. Native sources
// have a typed, actual coordinate instead, never a fabricated PDF page.
export const SCHEDULE_NATIVE_COLUMNS = ["source_format", "source_native_locator"];
export const SCHEDULE_EXPORT_COLUMNS = [...SCHEDULE_COLUMNS, ...SCHEDULE_DETAIL_COLUMNS, ...SCHEDULE_NATIVE_COLUMNS];

const NATIVE_LOCATORS = {
  csv: /^CSV record [1-9]\d*, column [A-Za-z0-9_. -]+$/,
  html: /^(?:HTML table row "[^"\r\n]+", cell [1-9]\d*|HTML text (?:p|li)\[[1-9]\d*\], chars [1-9]\d*-[1-9]\d*)$/,
  xlsx: /^worksheet "[^"\r\n]+" \/ cell [A-Z]{1,3}[1-9]\d*$/,
  docx: /^word\/document\.xml \/ table\[[1-9]\d*\] \/ tr\[[1-9]\d*\] \/ tc\[[1-9]\d*\]$/,
};
// Long literal HTML row labels can include detailed applicability language.
// The same length bound and typed grammar apply in both the row and registry;
// exact source/value binding and literal DOM text rendering are unchanged.
const MAX_NATIVE_LOCATOR_LENGTH = 1024;
const validNativeLocator = (format, locator) =>
  Object.hasOwn(NATIVE_LOCATORS, format) && typeof locator === "string" &&
  locator.length <= MAX_NATIVE_LOCATOR_LENGTH && NATIVE_LOCATORS[format].test(locator);
export const isNativeSchedule = r => Object.hasOwn(NATIVE_LOCATORS, r.source_format || "");
export const NATIVE_SCHEDULE_SOURCES_PATH = "sources/native-schedule-index.json";

// Registry bindings make each imported native record source-specific. Held
// observations can be shown as evidence, but never become rate/example rows.
export function nativeScheduleSources(raw) {
  if (raw?.version !== 1 || !Array.isArray(raw.sources)) return new Map();
  const sources = new Map(), bad = new Set();
  for (const s of raw.sources) {
    if (!s || typeof s !== "object" || !s.source_id || !/^[A-Za-z0-9._-]+$/.test(s.source_id)) continue;
    if (sources.has(s.source_id)) { bad.add(s.source_id); continue; }
    if (!isNativeSchedule(s) || !/^[0-9a-f]{64}$/.test(s.source_sha256 || "") ||
        !/^https:\/\//.test(s.official_source_url || "") || !Number.isSafeInteger(s.source_bytes) || s.source_bytes<1 ||
        typeof s.agency !== "string" || !s.agency || !Array.isArray(s.records)) { bad.add(s.source_id); continue; }
    const records = new Map(), locations = new Set();
    for (const r of s.records) {
      if (!r || !validNativeLocator(s.source_format, r.source_native_locator) ||
          typeof r.raw_value !== "string" || !r.raw_value || (r.schedule_row_id != null && typeof r.schedule_row_id !== "string") ||
          locations.has(r.source_native_locator) || (r.schedule_row_id && records.has(r.schedule_row_id))) {
        bad.add(s.source_id); break;
      }
      locations.add(r.source_native_locator);
      if (r.schedule_row_id) records.set(r.schedule_row_id, r);
    }
    sources.set(s.source_id, {...s, importedRecords: records});
  }
  for (const id of bad) sources.delete(id);
  return sources;
}

export function nativeScheduleBinding(r, sources) {
  if (!isNativeSchedule(r)) return true;
  const s = sources.get(r.source_id), cell = s?.importedRecords.get(r.schedule_row_id);
  return Boolean(s && cell && s.agency === r.agency && s.source_sha256 === r.source_sha256 &&
    s.source_format === r.source_format && s.official_source_url === r.official_source_url &&
    cell.source_native_locator === r.source_native_locator && cell.raw_value === r.rate_as_printed);
}



export const FEE_TYPES = [
  ["development_impact_fee", "Development impact fee"],
  ["capacity_charge", "Capacity charge"],
  ["school_facilities_fee", "School facilities fee"],
  ["parkland_in_lieu_fee", "Parkland in-lieu fee"],
  ["mitigation_in_lieu_fee", "Mitigation in-lieu fee"],
  ["housing_in_lieu_fee", "Housing in-lieu fee"],
  ["other", "Other"],
];

export const PURPOSES = [
  ["parks", "Parks"],
  ["transportation", "Transportation"],
  ["schools", "Schools"],
  ["water", "Water"],
  ["wastewater", "Wastewater"],
  ["drainage", "Drainage"],
  ["fire", "Fire"],
  ["police", "Police"],
  ["libraries", "Libraries"],
  ["general_public_facilities", "General public facilities"],
  ["affordable_housing", "Affordable housing"],
  ["habitat", "Habitat"],
  ["other", "Other"],
];

export const BASES = [
  ["per_dwelling_unit", "Per dwelling unit"],
  ["per_square_foot", "Per square foot"],
  ["per_bedroom", "Per bedroom"],
  ["per_trip", "Per trip"],
  ["per_edu", "Per equivalent unit (EDU, ERU)"],
  ["per_meter_size", "By meter size"],
  ["per_acre", "Per acre"],
  ["acres_per_dwelling_unit", "Acres of required parkland per dwelling unit"],
  ["acres_per_1000_residents", "Acres of required parkland per 1,000 residents"],
  ["square_feet_per_gross_acre", "Square feet of required parkland per gross acre"],
  ["acres_per_resident", "Acres of required parkland per projected resident"],
  ["land_value_per_acre", "Land value per acre of required parkland"],
  ["multiplier_of_valuation", "Multiplier of construction valuation"],
  ["percent_of_valuation", "Percent of valuation"],
  ["percent_of_fee", "Percent of another fee"],
  ["flat", "Flat amount"],
  ["per_other_unit", "Per other printed unit"],
];

export const RATE_STATUSES = [
  ["adopted", "Adopted"],
  ["reported", "Reported"],
  ["proposed", "Proposed"],
  ["maximum_justified", "Maximum justified"],
];

export const LAND_USES = [
  ["residential_single_family", "Single family"],
  ["residential_multifamily", "Multifamily"],
  ["residential_adu", "ADU"],
  ["residential_addition_or_remodel", "Addition or remodel"],
  ["residential_unspecified", "Residential"],
  ["commercial", "Commercial"],
  ["industrial", "Industrial"],
  ["mixed_use_unallocated", "Mixed use"],
  ["other_nonresidential", "Other nonresidential"],
  ["unknown", "Unknown"],
];

export const REVIEW_STATUSES = [
  ["unreviewed", "Unreviewed"],
  ["verified", "Verified"],
];

// The value a filter uses for rows whose basis the schedule does not print:
// the filter boxes' NONE, so "(not printed)" is one more choice in the box.
export const NO_BASIS = NONE;

// Where each purpose sits in the viewer's fee taxonomy (lib/taxonomy.js), as
// a Figures category filter value: a namespace, or namespace/subcategory.
export const PURPOSE_CATEGORY = {
  parks: "parks", transportation: "transport", schools: "schools", water: "water/supply",
  wastewater: "water/wastewater", drainage: "water/stormwater", fire: "safety/fire", police: "safety/police",
  libraries: "civic/libraries", general_public_facilities: "civic", affordable_housing: "housing",
  habitat: "environment/habitat", other: "other",
};

const CATEGORY_CHOICES = new Set(NAMESPACES.flatMap(([ns, , subs]) => [ns, `${ns}/`, ...subs.map(([sub]) => `${ns}/${sub}`)]));
export const isScheduleCategory = (value) => CATEGORY_CHOICES.has(value);

// Schedule purposes are already tagged in the release. Use their existing
// crosswalk, not the fee name rules used for collection figures.
function categoryForPurpose(purpose) {
  if (!Object.hasOwn(PURPOSE_CATEGORY, purpose)) return "";
  const value = PURPOSE_CATEGORY[purpose];
  const key = value.includes("/") ? value : `${value}/`;
  return isScheduleCategory(key) ? key : "";
}

// Preserve the published purpose, but expose the subcategories when the
// schedule itself identifies the program. Do not infer a subcategory for a
// generic park/housing line or classify a non-park program by a plan name.
function categoryForSchedule(row) {
  const purpose = row.purpose_category;
  const name = String(row.fee_program || "").toLowerCase();
  const use = String(row.land_use_as_printed || "").toLowerCase();
  const type = row.normalized_fee_type;
  const land = row.land_use_class || "";
  if (purpose === "parks") {
    if (type === "parkland_in_lieu_fee" || /\b(?:quimby|park\s*land\s*dedication|park\s+dedication|parks?\s+in[- ]lieu|in[- ]lieu\s+parks?)\b/.test(name)) return "parks/land";
    if (/\bpark(?:s|land)?\s+(?:development|improvement)\b/.test(name)) return "parks/development";
    if (/\brecreation(?:al)?\s+facilit(?:y|ies)\b/.test(name)) return "parks/recreation";
  }
  if (purpose === "affordable_housing") {
    // Commercial linkage and residential impact fees may share one printed
    // program heading. Classify the particular row, not the joint heading.
    const nonres = ["commercial","industrial","other_nonresidential"].includes(land) ||
      (!land || land === "unknown") && /^(?:office(?:\b|\/)|r&d\b|research and development\b|industrial\b|retail\b|lodging\b|commercial\b|nonresidential\b)/.test(use);
    if (nonres || /\b(?:commercial linkage|jobs[-– ]housing linkage|nonresidential housing impact)\b/.test(name))
      return "housing/linkage";
    if (type === "housing_in_lieu_fee" || /\b(?:housing|below[- ]market[- ]rate|bmr|inclusionary)\b.*\bin[- ]lieu\b/.test(name) ||
        /\bin[- ]lieu\b/.test(name) && /^(?:ownership|rental)\s+housing\b/.test(use))
      return "housing/inclusionary";
    if (land.startsWith("residential") && /\bhousing\b.*\bimpact\b/.test(name)) return "housing/impact";
  }
  return categoryForPurpose(purpose);
}

export const scheduleCategory = (row) => row.fee_category ?? categoryForSchedule(row);

export function scheduleCategoryOptions(rows) {
  const counts = new Map();
  for (const row of rows) {
    const category = scheduleCategory(row);
    counts.set(category, (counts.get(category) || 0) + 1);
  }
  return categoryTree(counts);
}

const maps = (list) => new Map(list);
const FEE_TYPE = maps(FEE_TYPES);
const PURPOSE = maps(PURPOSES);
const BASIS = maps(BASES);
const STATUS = maps(RATE_STATUSES);
const LAND_USE = maps(LAND_USES);
const REVIEW = maps(REVIEW_STATUSES);
const PURPOSE_ORDER = new Map(PURPOSES.map(([k], i) => [k, i]));

export const feeTypeLabel = (k) => FEE_TYPE.get(k) || k || "";
export const purposeLabel = (k) => PURPOSE.get(k) || k || "";
export const basisLabel = (k) => (k ? BASIS.get(k) || k : "Basis not printed");
export const statusLabel = (k) => STATUS.get(k) || k || "";
export const landUseLabel = (k) => LAND_USE.get(k) || k || "";

const DECIMAL = /^\d+(\.\d+)?$/;
const ISO_DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const POSITIVE_INT = /^[1-9]\d*$/;
const squash = (s) => String(s || "").replace(/\s+/g, "");

const small = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const tens = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
function under100(words) {
  if (words.length === 1 && small.includes(words[0])) return small.indexOf(words[0]);
  const n = tens.indexOf(words[0]), unit = small.indexOf(words[1]);
  if (n < 2) return NaN;
  if (words.length === 1) return n * 10;
  return words.length === 2 && unit >= 1 && unit <= 9 ? n * 10 + unit : NaN;
}
function under1000(words) {
  const n = small.indexOf(words[0]);
  if (words[1] !== "hundred" || n < 1 || n > 9) return under100(words);
  if (words.length === 2) return n * 100;
  const part = under100(words.slice(2));
  return part > 0 ? n * 100 + part : NaN;
}

function writtenDollars(value) {
  // Only accept complete currency phrases in the enacted text. Keep the
  // comparison in strings so that one cent cannot turn into ten cents.
  const text = value.toLowerCase().replace(/[-\u2010\u2011\s]+/g, " ");
  const m = /^([a-z ]+) dollars?(?: and ([a-z ]+) cents?)?$/.exec(text);
  if (!m) return null;
  const parts = m[1].split(/ thousand(?: |$)/);
  if (parts.length > 2) return null;
  const units = parts.at(-1) ? under1000(parts.at(-1).split(" ")) : 0;
  const thousands = parts.length === 2 ? under1000(parts[0].split(" ")) : 0;
  if (parts.length === 2 && (!thousands || (parts[1] && !units))) return null;
  const dollars = 1000 * thousands + units;
  if (!Number.isFinite(dollars)) return null;
  if (!m[2]) return String(dollars);
  const cents = under100(m[2].split(" "));
  return Number.isFinite(cents) ? dollars + "." + String(cents).padStart(2, "0") : null;
}

// Preserve the printed precision when converting fractional cents to
// dollars. Moving the decimal point in text also avoids binary rounding.
function dollarAmount(printed) {
  const value = printed.trim();
  if (/^[a-z]/i.test(value)) return writtenDollars(value);
  if (value === "-0-") return "0";
  const cents = /^(\d+)(?:\.(\d+))?\s*¢$/.exec(value) ||
    /^([2-9]|[1-9][0-9]) cents$/.exec(value);
  if (cents) {
    const whole = cents[1].padStart(3, "0");
    return whole.slice(0, -2).replace(/^0+(?=\d)/, "") + "." + whole.slice(-2) + (cents[2] || "");
  }
  return value.replace(/[$,\s]/g, "").replace(/^\./, "0.");
}

// Keep a percentage in its printed units. It is neither a dollar
// amount nor a decimal multiplier.
export function percentRate(r) {
  return r.basis === "percent_of_fee" || r.basis === "percent_of_valuation" ||
    /^(?:%|percent\b)/i.test((r.unit_as_printed || "").trim());
}

export function acreageRate(r) {
  return r.basis === "square_feet_per_gross_acre" || r.basis === "acres_per_1000_residents" || r.basis === "acres_per_dwelling_unit" || r.basis === "acres_per_resident";
}

function printedNumber(r) {
  if (r.basis === "multiplier_of_valuation") {
    const text = r.rate_as_printed.trim();
    return /^(?:\d+|\d*\.\d+)$/.test(text) ? text.replace(/^\./, "0.") : null;
  }
  if (acreageRate(r)) {
    const text = r.rate_as_printed.trim();
    if (r.basis === "square_feet_per_gross_acre" && /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(text)) return text.replace(/,/g, "");
    if (r.basis === "acres_per_resident" && /^five thousandths$/i.test(text)) return "0.005";
    if (r.basis === "acres_per_1000_residents" && /^(three|five)$/i.test(text)) return /^three$/i.test(text) ? "3" : "5";
    return /^(?:\d+|\d*\.\d+)$/.test(text) ? text.replace(/^\./, "0.") : null;
  }
  if (r.basis === "land_value_per_acre" && r.rate_as_printed.trim() === "$2.5 million") return "2500000";
  if (!percentRate(r)) return dollarAmount(r.rate_as_printed);
  const text = r.rate_as_printed.trim();
  if (/^one[-\u2010\u2011\s]half(?: of one)? percent$/i.test(text)) return "0.5";
  if (/^one and one[-\u2010\u2011\s]half percent$/i.test(text)) return "1.5";
  const fraction = /^1\s*\/\s*([24])\s*(?:%|percent)$/i.exec(text);
  if (fraction) return fraction[1] === "2" ? "0.5" : "0.25";
  const words = /^([a-z]+(?:[-\u2010\u2011\s]+[a-z]+)*)\s+percent$/i.exec(text);
  if (words) {
    const value = under1000(words[1].toLowerCase().split(/[-\u2010\u2011\s]+/));
    return Number.isFinite(value) ? String(value) : null;
  }
  return text.replace(/\s*(?:%|percent)$/i, "").replace(/^\./, "0.");
}

export function displayRate(r) {
  const raw = r.rate_as_printed;
  return r.rate && percentRate(r) && !/(%|percent)/i.test(raw + r.unit_as_printed) ? raw + "%" : raw;
}

// Problems with one row, as short sentences; an empty list means the row
// meets the schedule contract the viewer relies on.
export function rowProblems(r) {
  const out = [];
  const need = (k) => { if (!String(r[k] ?? "").trim()) out.push(`${k} is empty`); };
  for (const k of ["schedule_row_id", "agency", "entity_type", "fee_program", "normalized_fee_type", "purpose_category",
    "rate_as_printed", "rate_status", "source_sha256", "row_as_printed", "review_status"]) need(k);
  const format = r.source_format || "";
  const locator = r.source_native_locator || "";
  if (isNativeSchedule(r)) {
    need("source_id");
    if (!/^https:\/\//.test(r.official_source_url || "")) out.push("native source needs an HTTPS official_source_url");
    if (r.physical_pdf_page || r.printed_page) out.push("native source cannot have PDF pages");
    if (!validNativeLocator(format, locator)) out.push("source_native_locator is not a valid native coordinate");
  } else {
    if (format && format !== "pdf") out.push("source_format is not a supported source type");
    if (locator) out.push("PDF source cannot have a native coordinate");
    need("physical_pdf_page");
  }
  // Required codes are checked for emptiness above; basis and land_use_class may be empty.
  const inList = (k, m) => {
    const v = r[k] || "";
    if (v && !m.has(v)) out.push(`${k} ${JSON.stringify(v)} is not a known code`);
  };
  inList("normalized_fee_type", FEE_TYPE);
  inList("purpose_category", PURPOSE);
  inList("basis", BASIS);
  inList("land_use_class", LAND_USE);
  inList("rate_status", STATUS);
  inList("review_status", REVIEW);
  if (r.entity_type && !/^[a-z_]+$/.test(r.entity_type)) out.push("entity_type is not a code");
  if (r.rate) {
    if (!DECIMAL.test(r.rate)) out.push("rate is not a decimal amount");
    else if (printedNumber(r) !== r.rate) out.push("rate does not match rate_as_printed");
  }
  if (r.rate_as_printed && r.row_as_printed && !squash(r.row_as_printed).includes(squash(r.rate_as_printed))) {
    out.push("rate_as_printed is not inside row_as_printed");
  }
  for (const k of ["effective_date", "end_date"]) if (r[k] && !ISO_DATE.test(r[k])) out.push(`${k} is not a date`);
  if (r.effective_date && !r.date_as_printed) out.push("effective_date has no date_as_printed");
  if (r.physical_pdf_page && !POSITIVE_INT.test(r.physical_pdf_page)) out.push("physical_pdf_page is not a page number");
  if (r.authority_page && !POSITIVE_INT.test(r.authority_page)) out.push("authority_page is not a page number");
  if (r.statutory_authority && !r.authority_page) out.push("statutory_authority has no authority_page");
  if (r.source_sha256 && !/^[0-9a-f]{64}$/.test(r.source_sha256)) out.push("source_sha256 is not a SHA-256 hash");
  if (r.official_source_url && !/^https?:\/\//i.test(r.official_source_url)) out.push("official_source_url is not a web address");
  if (r.source_id && !/^[A-Za-z0-9._-]+$/.test(r.source_id)) out.push("source_id is not an identifier");
  return out;
}

// Parse the file. Rows that fail the contract are held out of every view and
// listed in rejected, so the page can say how many it set aside and why.
export function parseSchedules(text) {
  const { columns, rows } = parseCsvObjects(text);
  const missing = SCHEDULE_COLUMNS.filter((c) => !columns.includes(c));
  if (missing.length) throw new Error(`fee-schedules.csv is missing columns: ${missing.join(", ")}`);
  const seen = new Set();
  const good = [];
  const rejected = [];
  for (const r of rows) {
    const problems = rowProblems(r);
    const category = categoryForSchedule(r);
    if (!category) problems.push(`no fee category mapping for ${r.agency}: ${r.fee_program} (${r.purpose_category || "no purpose code"})`);
    if (r.schedule_row_id && seen.has(r.schedule_row_id)) problems.push("schedule_row_id repeats an earlier row");
    seen.add(r.schedule_row_id);
    if (problems.length) rejected.push({ id: r.schedule_row_id || "", problems });
    else good.push({ ...r, fee_category: category });
  }
  return { rows: good, rejected };
}

// The printed amount as a number, or null when the cell prints none. A
// missing amount is never read as zero.
export function rateValue(r) {
  return r.rate && DECIMAL.test(r.rate) ? Number(r.rate) : null;
}

// Each label is assigned only to the printed component cells in one subtotal.
// Work in integer units at the precision printed for the subtotal.
export function scheduleSubtotals(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (!row.subtotal_label) continue;
    const key = JSON.stringify([row.source_id, row.subtotal_label]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const checks = [];
  for (const group of groups.values()) {
    const r = group[group.length - 1];
    const printed = r.subtotal_printed_usd;
    if (group.some(x => x.basis === "multiplier_of_valuation" || percentRate(x) || x.basis === "land_value_per_acre" || acreageRate(x)) || !DECIMAL.test(printed) || group.length !== Number(r.subtotal_components)
        || new Set(group.map(x => x.schedule_row_id)).size !== group.length) continue;
    const digits = printed.split(".")[1]?.length || 0;
    const scaled = s => {
      const [whole, fraction = ""] = s.split(".");
      if (fraction.slice(digits).match(/[1-9]/)) return NaN;
      return Number(whole + fraction.slice(0, digits).padEnd(digits, "0"));
    };
    if (group.some(x => x.unit_as_printed !== r.unit_as_printed || x.basis !== r.basis ||
        x.subtotal_printed_usd !== printed || x.subtotal_components !== r.subtotal_components ||
        !DECIMAL.test(x.rate))) continue;
    const sum = group.reduce((total, x) => total + scaled(x.rate), 0);
    const target = scaled(printed);
    if (!Number.isSafeInteger(sum) || !Number.isSafeInteger(target)) continue;
    const diff = sum - target;
    const amount = n => (n / (10 ** digits)).toFixed(digits);
    checks.push({ row: r, components: group.length, calculated: amount(sum), printed, difference: amount(diff),
      result: diff === 0 ? "Exact" : 2 * Math.abs(diff) < group.length + 1 ? "Consistent with rounding" : "Review" });
  }
  return checks;
}

// Agencies, each with its rows grouped by purpose (in PURPOSES order) and,
// within a purpose, by fee program in the order the file lists them.
export function buildSchedules(rows) {
  const byName = new Map();
  for (const r of rows) {
    let a = byName.get(r.agency);
    if (!a) {
      a = { name: r.agency, entityType: r.entity_type, county: r.county || "", rows: [], sources: new Set() };
      byName.set(r.agency, a);
    }
    a.rows.push(r);
    a.sources.add(r.source_sha256);
  }
  const agencies = [...byName.values()].sort((x, y) => x.name.localeCompare(y.name));
  for (const a of agencies) a.purposes = groupByPurpose(a.rows);
  return { rows, agencies, byName };
}

export function groupByPurpose(rows, { byCategory = false, dir = "asc" } = {}) {
  const groups = new Map();
  for (const r of rows) {
    const key = byCategory ? scheduleCategory(r) : r.purpose_category;
    let g = groups.get(key);
    if (!g) {
      g = { purpose: key, label: byCategory ? categoryLabel(key) : purposeLabel(key), programs: new Map() };
      groups.set(key, g);
    }
    const programKey = `${r.fee_program}\u0000${r.source_sha256}\u0000${r.table_as_printed}`;
    let p = g.programs.get(programKey);
    if (!p) {
      p = { program: r.fee_program, feeType: r.normalized_fee_type, table: r.table_as_printed || "", rows: [] };
      g.programs.set(programKey, p);
    }
    p.rows.push(r);
  }
  const rank = byCategory ? categoryRank : (key) => PURPOSE_ORDER.get(key) ?? 99;
  const sign = dir === "desc" ? -1 : 1;
  return [...groups.values()]
    .sort((x, y) => (rank(x.purpose) - rank(y.purpose)) * sign)
    .map((g) => ({ ...g, programs: [...g.programs.values()] }));
}

// The row field each statewide filter reads.
export const FILTER_FIELDS = {
  type: "normalized_fee_type", purpose: "purpose_category", status: "rate_status", basis: "basis", county: "county", agencies: "agency",
};

// Same class/type convention as the Coverage tab: a class or its own
// subtype can be selected without treating one printed type as another.
export const SCHEDULE_ENTITY_GROUPS = new Map([
  ["municipal", "Cities and counties"], ["school", "School districts"],
  ["special", "Special districts"], ["other", "Other entities"],
]);

export function scheduleEntityClass(type) {
  if (["city", "town", "county", "city_and_county"].includes(type)) return "municipal";
  if (/(?:^|_)school_district$|^county_office_of_education$/.test(type || "")) return "school";
  if (!type || ["other", "state", "state_agency", "federal", "regional_agency"].includes(type)) return "other";
  return "special";
}

export function scheduleEntityMatches(raw, type, cls = scheduleEntityClass(type)) {
  const wanted = splitChoice(raw);
  return !wanted.length || wanted.some(k => k === cls || k === cls + ":" + (type || NONE));
}

// Classify the unit and period before permitting a numeric comparison.
export function scheduleLandUse(r) {
  const x = r.land_use_class || "unknown";
  if (x.startsWith("residential")) return "residential";
  if (["commercial", "industrial", "other_nonresidential"].includes(x)) return "nonresidential";
  if (x.startsWith("mixed")) return "mixed";
  return "not_split";
}

const SCHEDULE_LAND_TAG = {
  residential_single_family:"residential/single-family", residential_multifamily:"residential/multifamily",
  residential_adu:"residential/adu", residential_addition_or_remodel:"residential/addition-remodel",
  residential_unspecified:"residential/unspecified", commercial:"nonresidential/commercial",
  industrial:"nonresidential/industrial", other_nonresidential:"nonresidential/other",
  mixed_use_unallocated:"mixed/combined", unknown:"unknown/unspecified",
};
export const scheduleLandUseTag = r => SCHEDULE_LAND_TAG[r.land_use_class] ||
  (r.land_use_class ? "unknown/unspecified" : "unknown/not-recorded");
export const scheduleLandUseParam = v => v === "not_split" ? "unknown" : landUseParam(v);

export function scheduleYearEvidence(r) {
  const period = printedFiscalYear(r.date_as_printed);
  if (period != null) return [period + "-" + String(period + 1).slice(-2)];
  if (!ISO_DATE.test(r.effective_date || "")) return [];
  const first = Number(r.effective_date.slice(0,4)) - (r.effective_date.slice(5,7) < "07" ? 1 : 0);
  const last = ISO_DATE.test(r.end_date || "") ? Number(r.end_date.slice(0,4)) - (r.end_date.slice(5,7) < "07" ? 1 : 0) : first;
  return last >= first && last-first <= 60
    ? Array.from({length:last-first+1}, (_,i) => (first+i) + "-" + String(first+i+1).slice(-2)) : [];
}

// Keep the literal unit in the release row and CSV. Where a verified
// schedule contradicts an annual table, make that conflict visible in the
// roster, program grid and report, even without opening the source drawer.
export function scheduleDisplayUnit(r) {
  const unit = r.unit_as_printed || "";
  if (r.basis === "per_other_unit" && unit === "per 1,000 sq.ft." &&
      r.applicability_conditions?.startsWith("Conflicting sources • The adopted schedule specifies per business.")) {
    return `Per business (annual table prints “${unit}”)`;
  }
  if (!r.applicability_conditions?.startsWith("Conflicting sources • ") || !/^per acre$/i.test(unit)) return unit;
  const corrected = r.basis === "per_dwelling_unit" ? basisLabel(r.basis)
    : r.basis === "per_other_unit" && /\bper set\b/i.test(r.applicability_conditions) ? "Per set" : "";
  return corrected ? `${corrected} (annual table prints “${unit}”)` : unit;
}

export function scheduleComparisonKey(r) {
  if (r.applicability_conditions?.startsWith("Conflicting sources • ")) return "";
  if (!r.basis || !r.unit_as_printed || !r.rate_status) return "";
  const unit = r.unit_as_printed.trim().replace(/\s+/g, " ").toLowerCase();
  const dates = printedFiscalYear(r.date_as_printed) ||
    (r.effective_date ? [r.effective_date, r.end_date || ""].join(" → ") : "");
  if (!unit || !dates) return "";
  return JSON.stringify([r.basis, unit, r.rate_status, dates]);
}

// A scoped rate group compares the normalized fee category and recorded land
// use as well as unit, status and dates. Keep the old four-field key readable
// for shared links; the new selector does not create new broad legacy links.
export function scheduleScopedComparisonKey(r) {
  const key = scheduleComparisonKey(r), category = scheduleCategory(r);
  if (!key || !category) return "";
  return JSON.stringify([...JSON.parse(key),category,r.land_use_class || "unknown"]);
}
export function scheduleComparisonMatches(r,key) {
  return Boolean(key) && (scheduleComparisonKey(r) === key || scheduleScopedComparisonKey(r) === key);
}

// Statewide filters. Each is "" for all, one code, or several joined by "|"
// (any of them matches); NO_BASIS, or NONE in any filter, picks rows that
// leave the field empty. skip names a filter to leave out, so a filter box
// can count its choices against the others.
export function filterSchedules(rows, f = {}, { skip = "" } = {}) {
  const terms = String(f.q || "").toLowerCase().split(/\s+/).filter(Boolean);
  const tests = Object.entries(FILTER_FIELDS).filter(([k]) => k !== skip && f[k]).map(([k, field]) => [String(f[k]), field]);
  const categories = skip === "category" ? [] : splitChoice(f.category);
  const wanted = new Set(categories);
  const scope = skip === "scope" ? "" : splitChoice(f.scope).map(scheduleLandUseParam).filter(Boolean).join("|") || f.scope;
  return rows.filter((r) => {
    if (skip !== "entity" && !scheduleEntityMatches(f.entity, r.entity_type)) return false;
    if (skip !== "fy" && f.fy) {
      const y = scheduleYearEvidence(r);
      if (!splitChoice(f.fy).some(k => k === NONE ? !y.length : y.includes(k))) return false;
    }
    if (scope && !matchesLandUse(scope,scheduleLandUseTag(r))) return false;
    if (skip !== "compare" && f.compare && !scheduleComparisonMatches(r,f.compare)) return false;
    if (wanted.size && !categoryMatches(wanted, scheduleCategory(r))) return false;
    for (const [want, field] of tests) if (!matchesChoice(want, r[field] || "")) return false;
    if (terms.length && skip !== "q") {
      const hay = [r.agency, r.county, r.fee_program, r.land_use_as_printed, r.applicability_conditions,
        r.unit_as_printed, r.rate_as_printed, r.date_as_printed, r.source_id, r.row_as_printed,
        r.table_as_printed, r.adopting_instrument, r.source_format, r.source_native_locator, statusLabel(r.rate_status), basisLabel(r.basis),
        r.agency_as_printed, r.unit_note_as_printed, r.tier_or_band, r.methodology_formula,
        r.indexing_rule, r.exemptions_credits, r.footnote_as_printed, r.fund, r.nexus_study,
        r.local_authority, r.statutory_authority, r.effective_date, r.end_date, r.printed_page,
        feeTypeLabel(r.normalized_fee_type), purposeLabel(r.purpose_category),
        r.subtotal_label, r.subtotal_printed_usd, r.subtotal_components,
        categoryLabel(scheduleCategory(r)), landUseLabel(r.land_use_class)].join("\n").toLowerCase();
      if (!terms.every((t) => hay.includes(t))) return false;
    }
    return true;
  });
}

// How many rows carry each value of key, in the order of the code list.
export function facetCounts(rows, key, list) {
  const counts = new Map();
  for (const r of rows) counts.set(r[key] || "", (counts.get(r[key] || "") || 0) + 1);
  const out = list.filter(([k]) => counts.get(k)).map(([k, label]) => ({ value: k, label, count: counts.get(k) }));
  if (counts.get("")) out.push({ value: "", label: "", count: counts.get("") });
  return out;
}

export const SORTS = {
  agency: (r) => r.agency.toLowerCase(),
  program: (r) => r.fee_program.toLowerCase(),
  category: (r) => scheduleCategory(r) ? categoryRank(scheduleCategory(r)) : null,
  land: (r) => (r.land_use_as_printed || landUseLabel(r.land_use_class) || "").toLowerCase(),
  rate: rateValue,
  basis: (r) => basisLabel(r.basis).toLowerCase(),
  status: (r) => statusLabel(r.rate_status).toLowerCase(),
  date: (r) => r.effective_date || "",
  start: (r) => r.effective_date || "",
  end: (r) => r.end_date || "",
  county: (r) => (r.county || "").toLowerCase(),
  type: (r) => feeTypeLabel(r.normalized_fee_type).toLowerCase(),
  purpose: (r) => purposeLabel(r.purpose_category).toLowerCase(),
  use: (r) => (r.land_use_as_printed || "").toLowerCase(),
  unit: (r) => (r.unit_as_printed || "").toLowerCase(),
  tier: (r) => (r.tier_or_band || "").toLowerCase(),
};

// Sort a copy. Rows with no printed amount sort after every amount in both
// directions; fee ties are alphabetical, others keep file order.
export function sortSchedules(rows, sort = { col: "agency", dir: "asc" }) {
  const key = Object.hasOwn(SORTS, sort.col) ? SORTS[sort.col] : SORTS.agency;
  const sign = sort.dir === "desc" ? -1 : 1;
  return rows
    .map((r, i) => ({ r, i, k: key(r) }))
    .sort((a, b) => {
      const an = a.k == null || a.k === "";
      const bn = b.k == null || b.k === "";
      if (an !== bn) return an ? 1 : -1;
      if (!an && a.k !== b.k) return (a.k < b.k ? -1 : 1) * sign;
      return (sort.col === "rate" ? a.r.agency.localeCompare(b.r.agency) || a.r.fee_program.localeCompare(b.r.fee_program) : 0) || a.i - b.i;
    })
    .map((x) => x.r);
}

// Where the evidence links go: the release's own copy of the document when
// the release holds it, and the agency's published file, both at that page.
export function evidenceFor(r, hasSource) {
  // A native file is linked to the publisher. Do not load it into PDF.js or
  // expose a private release asset via the document gate.
  if (isNativeSchedule(r)) return { sourceId: "", page: null, url: r.official_source_url || "",
    format: r.source_format, locator: r.source_native_locator };
  const page = Number(r.physical_pdf_page) || null;
  const sourceId = r.source_id && hasSource(r.source_id) ? r.source_id : "";
  return { sourceId, page, url: r.official_source_url || "" };
}

// Split a "; " or " | " joined field back into its printed parts.
export const conditionParts = (s) => String(s || "").split("; ").filter(Boolean);
export const footnoteParts = (s) => String(s || "").split(" | ").filter(Boolean);

export function scheduleStats(rows) {
  const agencies = new Set(rows.map((r) => r.agency));
  const documents = new Set(rows.map((r) => r.source_sha256));
  const priced = rows.filter((r) => rateValue(r) != null).length;
  return { rows: rows.length, agencies: agencies.size, documents: documents.size, priced, unpriced: rows.length - priced };
}

// A city or county can publish another authority’s fee. An attributed
// district row counts only for the authority named in the source note.
// Limit abbreviations and variations in legal names to the reviewed tables.
const programNames = new Map([
  ["st-helena-b96e14ba6033", ["Saint Helena Unified", "St. Helena Unified School District"]],
  ["placerville-93f9826fcd3f", ["El Dorado Irrigation District", "EID"]],
  ["alpine-county-d67bf20d73a7", ["Kirkwood Meadows Public Utilities District", "Kirkwood Meadows Public Utility District"]],
  ["del-norte-county-447c4a41a02c", ["County Service Area No. 1 (Del Norte)", "Del Norte County Service Area No. 1"]],
]);
const programMarker = /^(?:Regional program|District program|Other agency) • /;

export function matchesProgramAuthority(row) {
  for (const text of [row.applicability_conditions, row.fee_program]) {
    const marker = programMarker.exec(text || "");
    if (!marker) continue;
    const kind = scheduleEntityClass(row.entity_type);
    if (kind !== "school" && kind !== "special") return false;
    const printed = text.slice(marker[0].length);
    const matches = name => printed === name || printed.startsWith(name + ". ") ||
      printed === name + "." || printed.startsWith(name + " • ");
    if (matches(row.agency)) continue;
    const alias = programNames.get(row.source_id);
    if (!alias || alias[0] !== row.agency || !matches(alias[1])) return false;
  }
  return true;
}

// District service areas and regional minimums do not supply schedules
// for the municipalities they overlap.
function scheduleName(name) {
  // Strip one type marker. Amador City keeps “City” in its actual name.
  const lower = name.toLowerCase();
  const prefix = /^(city of |town of |county of )/;
  const n = (prefix.test(lower) ? lower.replace(prefix, "") : lower.replace(/ (city|town|county)$/, ""))
    .replace(/[^a-z0-9]/g, "");
  return ({elpasoderoblespasorobles:"pasorobles", sanbuenaventuraventura:"ventura",
    cityandcountyofsanfrancisco:"sanfrancisco"})[n] || n;
}

function printedFiscalYear(label) {
  // A rate may start before the edition that carries it. Only use a
  // standalone period or a printed heading, never a date in a file name.
  const fiscalStart = /^July 1, (20\d\d) • July 1st \(Fiscal Year\)$/.exec(label);
  if (fiscalStart) return Number(fiscalStart[1]);
  const periods = new Set();
  for (const part of String(label || "").split("•")) {
    const token = part.trim();
    const ending = /^(?:FY|FISCAL YEAR) (20\d\d)$/i.exec(token);
    if (ending) periods.add(Number(ending[1]) - 1);
    const heading = token.replace(/^Calculations for /i, "")
      .replace(/(?:, Updated| effective|(?: Fee)? \(Effective) July 1, 20\d\d(?: \(1\)|\))?$/i, "")
      .replace(/\. CPI Increase Effective .+$/, "");
    const m = /^(FY\s*|FISCAL YEAR )?((?:20)?\d\d)\s*(?:[‐–/-]| to )\s*((?:20)?\d\d)(?: FEES)?$/i.exec(heading);
    if (!m || (!m[1] && m[2].length === 2)) continue;
    const first = m[2].length === 2 ? 2000 + Number(m[2]) : Number(m[2]);
    if ((first + 1) % 100 === Number(m[3].slice(-2))) periods.add(first);
  }
  return periods.size === 1 ? [...periods][0] : null;
}

// Some quarterly schedules print an update date and explicit validity
// through quarter-end, without saying when the rates first took effect.
// Only credit that quarter. Keep the effective date blank.
function validQuarter(label, end, today) {
  if (!end || end < today || end.slice(0, 4) !== today.slice(0, 4) ||
      Math.ceil(+end.slice(5, 7) / 3) !== Math.ceil(+today.slice(5, 7) / 3) ||
      !["03-31", "06-30", "09-30", "12-31"].includes(end.slice(5))) return false;
  const m = /^(?:Above|Fees) valid (?:thru|through|to) (\d\d)\/(\d\d)\/(20\d\d) \(updated (\d\d)\/(\d\d)\/(20\d\d)(?:[ ;]+CPI[: ]+\w+)?\)$/i.exec(label);
  if (!m || end !== `${m[3]}-${m[1]}-${m[2]}`) return false;
  const updated = `${m[6]}-${m[4]}-${m[5]}`;
  const date = new Date(updated);
  return updated <= today && Number.isFinite(+date) && date.toISOString().slice(0, 10) === updated;
}

// Annual columns can identify a calendar edition without giving a precise
// effective date. A report's print date alone says nothing about its rates.
function calendarEdition(label, start, end) {
  // The two printed updates bound the annual edition. The update month
  // gives no exact effective day, so leave the start date empty.
  const cycle = /^LAST UPDATED: January (20\d\d) • Next Scheduled Update: January (?:1, )?(20\d\d)$/.exec(label);
  if (cycle && !start && Number(cycle[2]) === Number(cycle[1]) + 1 && end === cycle[1] + "-12-31") {
    return Number(cycle[1]);
  }
  const impact = /^(20\d\d) IMPACT FEE SCHEDULE$/i.exec(label);
  if (impact) return Number(impact[1]);
  const adjusted = /^(20\d\d) Adjusted Development Impact Fees • July 1, \1$/i.exec(label);
  if (adjusted && start === adjusted[1] + "-07-01") return Number(adjusted[1]);
  const annual = /^(?:Development Impact Fee Schedule \((20\d\d)\)|Fee Schedule (20\d\d) \(FSA-[0-9-]+\)(?: • FSA[\d()-]+)?)$/i.exec(label);
  if (annual) return Number(annual[1] || annual[2]);
  const cpi = /^Effective January 1, (20\d\d) • Annual CPI, [^•]+ • [\d.]+% • 1\/1\/\1$/i.exec(label);
  return cpi && start === cpi[1] + "-01-01" ? Number(cpi[1]) : null;
}

function scheduleSnapshot(label, today, conditions) {
  // A later public record can confirm a rate carried over from an earlier
  // schedule. Require both its printed date and the citation on the row.
  const confirmation = /^Current rate confirmed ([A-Z][a-z]+ [0-9]{1,2}, 20[0-9]{2})\. /.exec(conditions);
  if (confirmation && /https:\/\//.test(conditions)) {
    const day = new Date(confirmation[1] + " UTC");
    if (Number.isFinite(+day) && day.toLocaleDateString("en-US", {
      timeZone:"UTC", month:"long", day:"numeric", year:"numeric"
    }) === confirmation[1]) {
      const iso = day.toISOString().slice(0,10);
      const dates = label.split(" • ");
      if (iso <= today && (dates.includes(confirmation[1]) || dates.includes(iso))) return iso;
    }
  }
  const m = /^Current Master Fee Schedule • Print Date: (\d{1,2})\/(\d{1,2})\/(20\d\d)$/i.exec(label);
  if (!m) return "";
  const day = [m[3],m[1].padStart(2,"0"),m[2].padStart(2,"0")].join("-");
  const d = new Date(day);
  return day <= today && Number.isFinite(+d) && d.toISOString().slice(0,10) === day ? day : "";
}

const confirmationDate = (date) => {
  if (typeof date !== "string" || !ISO_DATE.test(date)) return false;
  const day = new Date(date + "T00:00:00Z");
  return Number.isFinite(+day) && day.toISOString().slice(0,10) === date;
};
const confirmationText = (value) => typeof value === "string" && Boolean(value.trim());
const confirmationUrl = (value) => {
  if (!confirmationText(value)) return false;
  try { return new URL(value).protocol === "https:" && /^https:\/\//.test(value); }
  catch { return false; }
};

// Validate the fields actually used to infer currentness. A malformed scoped
// listing must not degrade into an apparently valid but unscoped listing,
// nor silently turn a directory outage into a confirmed empty directory.
function validScheduleConfirmation(r) {
  if (!r || !confirmationText(r.source_id) || !confirmationText(r.jurisdiction) ||
      !confirmationText(r.heading) || !/^[a-f0-9]{64}$/.test(r.source_sha256 || "") ||
      !/^[a-f0-9]{64}$/.test(r.capture_sha256 || "") ||
      !confirmationUrl(r.url) || !confirmationUrl(r.official_source_url) || !confirmationDate(r.observed_date)) return false;
  if (r.valid_through != null && (!confirmationDate(r.valid_through) || r.valid_through < r.observed_date)) return false;
  if (r.schedule_row_ids != null && (!Array.isArray(r.schedule_row_ids) || !r.schedule_row_ids.length ||
      r.schedule_row_ids.some(id => !confirmationText(id)) || new Set(r.schedule_row_ids).size !== r.schedule_row_ids.length)) return false;
  if (r.required_page != null && (!/^[1-9]\d*$/.test(String(r.required_page)) ||
      !Number.isSafeInteger(Number(r.required_page)))) return false;
  if (r.required_effective_date != null && !confirmationDate(r.required_effective_date)) return false;
  if (r.fee_program != null && !confirmationText(r.fee_program)) return false;
  if (r.dated_listing != null && typeof r.dated_listing !== "boolean") return false;
  return true;
}

// Verified directory returns null only when the release manifest omits the file.
export async function loadScheduleConfirmations(verifiedDirectory) {
  try {
    if (typeof verifiedDirectory !== "function") throw Error("Manifest verification unavailable");
    const directory = await verifiedDirectory("data/fee-schedule-confirmations.json");
    if (directory === null) return [];
    const rows = directory?.[0];
    if (!Array.isArray(rows) || rows.some(r => !validScheduleConfirmation(r))) throw Error("Malformed confirmation directory");
    return rows;
  } catch {
    return null;
  }
}

export function scheduleCoverageStatus(a) {
  if (a.dated) return "current";
  if (a.rates) return a.currentEvidenceUnavailable ? "currentness_unknown" : a.recheckRates ? "recheck" : "other";
  if (a.proposals || a.studyLimits) return "study";
  return a.parklandFactors || programEvidenceCounts(a).withMethods ? "formula" : "absent";
}

// Evidence is counted by distinct printed labels, not declared to be a
// complete inventory of the underlying legal programs. A rate schedule can
// have many rate cells for one program, and some lawful programs are formulas
// without any fixed dollar value. Never sum across these labels.
function noteProgramEvidence(a, r) {
  if (!a.programEvidence) a.programEvidence = new Map();
  const key = JSON.stringify([r.purpose_category, r.normalized_fee_type, r.fee_program]);
  if (!a.programEvidence.has(key)) a.programEvidence.set(key, {
    label:r.fee_program, purpose:r.purpose_category, type:r.normalized_fee_type,
    rows:0, verified:0, numericRates:0, unpricedMethods:0, currentRates:0, parklandFactors:0, proposals:0, studyLimits:0,
  });
  const p = a.programEvidence.get(key);
  p.rows++;
  if (r.review_status !== "verified") return p;
  p.verified++;
  const numeric = r.rate != null && String(r.rate).trim() !== "";
  if (r.rate_status === "proposed") p.proposals++;
  if (r.rate_status === "maximum_justified") p.studyLimits++;
  if (r.rate_status === "adopted" || r.rate_status === "reported") {
    if (numeric && acreageRate(r)) p.parklandFactors++;
    else if (numeric) p.numericRates++;
    // This is a source-method observation, not an inferred fee or finding
    // that a method is currently operative. Explicit non-applicability is
    // retained in the raw row and never treated as a monetary rate.
    else if (String(r.methodology_formula || "").trim() && !/^(?:N\/?A|not applicable|not printed|not available|none|no fee|no charge|exempt|waived|[-—–]+)$/i.test(String(r.rate_as_printed||"").trim())) p.unpricedMethods++;
  }
  return p;
}
export function programEvidenceCounts(a) {
  const programs = [...(a.programEvidence?.values() || [])];
  return {
    labels:programs.length,
    verified:programs.filter(p=>p.verified > 0).length,
    withRates:programs.filter(p=>p.numericRates > 0).length,
    current:programs.filter(p=>p.currentRates > 0).length,
    withMethods:programs.filter(p=>p.unpricedMethods > 0 || p.parklandFactors > 0).length,
  };
}

// Patterson's February 4, 2026 statement says the court prohibited imposing
// its 2024 development impact fees. A live link to their older schedule is not
// a finding that collection resumed. Limit this hold to the exact affected
// Resolution 2024-59 cells; preserve printed values, adoption and history.
// https://www.pattersonca.gov/m/newsflash/Archive/Item/587?arcId=1311
// May 5, 2026 council minutes p.3 report judgment and appeal, not a stay:
// https://pattersonca.primegov.com/Public/CompiledDocument?compiledMeetingDocumentFileId=2464
// Resolution 9600 adopted 11/10/26; staff report 11/24/26 p.1
// confirms the new TIM rates start January 11, 2027. Bind both periods
// to the exact source, adoption, row identities and printed cells. The
// old schedule may not be treated as expired merely because 2026 ends.
// https://www.cityofplacerville.org/media/City%20Council%20Staff%20Reports/2026/11%2024%202026/75_SR%2011-24%20TIM%20Fee%20Second%20Reading%20of%20Ordinance%20-%20SR%20Final.pdf
function placervilleTimTransition(r) {
  if (r.agency !== "City of Placerville" || r.county !== "El Dorado" ||
      r.entity_type !== "city" || r.rate_status !== "adopted" ||
      r.purpose_category !== "transportation" || r.end_date) return null;
  if (r.source_id === "placerville-93f9826fcd3f" &&
      r.source_sha256 === "93f9826fcd3f6ac5dc47d3dea5a667d8f2b0cda0961710b2be0f03626a1038df" &&
      r.official_source_url === "https://www.cityofplacerville.org/media/Development%20Services%20Department/2026-city-of-placerville-fee-schedule-7-20-26.pdf" &&
      r.adopting_instrument === "Resolution #9399" &&
      r.effective_date === "2025-04-14" &&
      r.date_as_printed === "Effective 4/14/2025 • Updated 9/1/26 MKS" &&
      r.fee_program === "Traffic Impact – TIM Fees" &&
      String(r.physical_pdf_page) === "5" &&
      /^placerville-93f9826fcd3f-p5-0(?:1[89]|2[0-6])$/.test(r.schedule_row_id))
    return "old";
  if (r.source_id === "placerville-1d3f50350159" &&
      r.source_sha256 === "1d3f503501592a23d1acc66ba5207245a707ee314f1ebcedc21297b65eb7dfc3" &&
      r.official_source_url === "https://www.cityofplacerville.org/media/City%20Council%20Staff%20Reports/2026/11%2010%202026/101_ExhA%2011-10%20TIM%20Fee%20Program%20Update%20-%20Exhibit%20A.pdf" &&
      r.adopting_instrument === "Resolution No. 9600, November 10, 2026" &&
      r.effective_date === "2027-01-11" &&
      r.date_as_printed === "Effective January 11, 2027" &&
      ((r.fee_program === "Transportation Impact Mitigation • Residential" &&
       String(r.physical_pdf_page) === "1" && /^placerville-1d3f50350159-p1-00[1-9]$/.test(r.schedule_row_id)) ||
       (r.fee_program === "Transportation Impact Mitigation • Commercial" &&
        String(r.physical_pdf_page) === "2" && /^placerville-1d3f50350159-p2-01[0-6]$/.test(r.schedule_row_id))))
    return "new";
  return null;
}

function currentRateHold(r, today) {
  if (placervilleTimTransition(r) === "old" && today >= "2027-01-11") return true;
  // Hesperia's December 15, 2026 packet (physical p.184, also p.85)
  // confirms collection of the A-04 overlay ceased in 2025. The exact
  // cessation date and legal repeal are not established. Preserve the
  // printed amounts but disallow current confirmation from a stale listing.
  // https://hesperia.granicus.com/DocumentViewer.php?file=hesperia_1da19a4e1d72161cb526b73cced40ed2.pdf&view=1#page=184
  const hesperiaA04 = today >= "2026-12-15" && r.agency === "City of Hesperia" &&
    r.county === "San Bernardino" && r.entity_type === "city" &&
    r.fee_program === "A-04 Drainage DIF Fees" &&
    ((r.source_id === "hesperia-c440b65fb3c4" &&
      r.source_sha256 === "c440b65fb3c4f992db80637ee958dbc433b5ce788ac12288ee137e8013957133" &&
      String(r.physical_pdf_page) === "18" && /^hesperia-c440b65f-p18-s04[6-8]$/.test(r.schedule_row_id)) ||
     (r.source_id === "hesperia-a13cc0c66cf1" &&
      r.source_sha256 === "a13cc0c66cf159ee11c5a5415980dec3ffd387e5b51c30ae87caef741c68488a" &&
      String(r.physical_pdf_page) === "19" && /^hesperia-a13cc0c66cf1-p19-03[6-8]$/.test(r.schedule_row_id)));
  return hesperiaA04 || (today >= "2026-02-04" &&
    r.agency === "City of Patterson" && r.county === "Stanislaus" && r.entity_type === "city" &&
    r.source_id === "patterson-2b131a0facd2" &&
    r.source_sha256 === "2b131a0facd2d6e6d28bf6433a6c3879aa445f62f9298aae4a52c37ee72d153b" &&
    r.adopting_instrument === "Resolution 2024-59" && r.effective_date === "2025-12-15" &&
    ((String(r.physical_pdf_page) === "2" && /^patterson-2b131a0facd2-p2-00[1-6]$/.test(r.schedule_row_id)) ||
     (String(r.physical_pdf_page) === "4" && /^patterson-2b131a0facd2-p4-(?:00[7-9]|01[0-7])$/.test(r.schedule_row_id))));
}

export function scheduleCoverage(roster, rows, today, confirmations = [], currentRows = null) {
  // A dated, explicit current listing is evidence for that observation
  // only. Keep printed start and end dates intact, including blank dates.
  const currentEvidenceUnavailable = confirmations === null;
  const listings = new Map();
  for (const c of confirmations || []) {
    if (!validScheduleConfirmation(c) || c.observed_date > today) continue;
    // A calendar-year listing may expire before the fiscal year ends.
    // This limit applies to the observation only, leaving printed dates intact.
    // Retain expired observations solely for recheck evidence; the current
    // matcher below still requires valid_through to cover today.
    const key = JSON.stringify([c.jurisdiction, c.source_id, c.source_sha256, c.official_source_url]);
    // Multiple observations of one source can confirm disjoint subsets.
    // Keep each scope, then choose the newest matching observation per row.
    if (!listings.has(key)) listings.set(key, []);
    listings.get(key).push(c);
  }
  for (const group of listings.values())
    group.sort((a, b) => b.observed_date.localeCompare(a.observed_date));
  const yearOf = date => Number(date.slice(0, 4)) - (date.slice(5, 7) < "07" ? 1 : 0);
  const fy = yearOf(today);
  const records = roster.map(a => ({ ...a, publishers: new Set(), documents: new Set(), rates: 0,
    dated: 0, latest: "", years: new Map() }));
  const index = new Map();
  const districtName = (name, school) => school ? name.toLowerCase().replace(/ school district$/, "") : name.toLowerCase();
  const key = (county, type, name) => JSON.stringify([county, type, name]);
  for (const a of records) {
    for (const name of [a.name, ...(a.names || []), ...(a.aliases || [])]) {
      if (typeof name !== "string") continue;
      const k = key(a.county, a.cls === "school" ? "school" : a.type,
        a.cls === "municipal" ? scheduleName(name) : districtName(name, a.cls === "school"));
      const keys = [k];
      // Some district tariffs omit the county. Only allow a unique statewide
      // match of the same type, never fall back when the counties disagree.
      if (a.cls !== "municipal") keys.push(key("", a.cls === "school" ? "school" : a.type,
        districtName(name, a.cls === "school")));
      for (const id of keys) {
        if (!index.has(id)) index.set(id, a);
        else if (index.get(id) !== a) index.set(id, null);
      }
    }
  }
  // Five exact municipal publishers use an incorporated-town label or
  // the city label for the consolidated city/county. Census canonical
  // roster types differ. Require the named canonical record, county and
  // exact alias, and never override an existing or ambiguous key.
  const municipalAliases = new Map([
    [key("Santa Clara", "town", "Town of Los Gatos"), ["city", "Los Gatos town"]],
    [key("Marin", "town", "Town of San Anselmo"), ["city", "San Anselmo town"]],
    [key("San Bernardino", "town", "Town of Apple Valley"), ["city", "Apple Valley town"]],
    [key("Marin", "town", "Town of Corte Madera"), ["city", "Corte Madera town"]],
    [key("San Francisco", "city", "City and County of San Francisco"), ["city_and_county", "City and County of San Francisco"]],
  ]);
  const extra = new Map();
  for (const r of rows) {
    const type = r.entity_type;
    const municipal = scheduleEntityClass(type) === "municipal";
    const k = key(r.county, type.endsWith("school_district") ? "school" : type,
      municipal ? scheduleName(r.agency) : districtName(r.agency, type.endsWith("school_district")));
    let a = index.get(k);
    if (!a && !index.has(k) && municipal) {
      const alias = municipalAliases.get(key(r.county, type, r.agency));
      if (alias) {
        const [canonicalType, canonicalName] = alias;
        const target = index.get(key(r.county, canonicalType, scheduleName(r.agency)));
        if (target?.cls === "municipal" && target.name === canonicalName &&
            target.type === canonicalType && target.county === r.county &&
            [target.name, ...(target.names || []), ...(target.aliases || [])].includes(r.agency)) a = target;
      }
    }
    // Official district ordinance cover and current tariff identify this same issuer.
    // Admit only the two exact source bindings, not a general alias relaxation.
    const westValleyName = "West Valley Sanitation District of Santa Clara County (Santa Clara)";
    const westValley = r.agency === "West Valley Sanitation District" &&
      r.county === "Santa Clara" && type === "special_district" && (
        (r.source_id === "west-valley-sanitation-district-30e812cd9cc8" &&
          r.source_sha256 === "30e812cd9cc852c2af3a5ca88047643ef90d978b3cbad09281c11af0332493aa") ||
        (r.source_id === "west-valley-sanitation-district-1ad43de784a9" &&
          r.source_sha256 === "1ad43de784a93bc97d1d070513e41ff6dc74a0ff898cfe4bc2000d5956c7f0be"));
    if (!a && !index.has(k) && westValley) {
      const target = index.get(key(r.county, type, districtName(westValleyName, false)));
      if (target?.cls === "special" && target.name === westValleyName && target.county === r.county && target.type === type) a = target;
    }
    if (!index.has(k) && type === "special_district") {
      // LAFCO's Hesperia service review identifies the 1975 district by
      // both names. The Yucaipa district serves Calimesa in Riverside,
      // with San Bernardino as principal county. Preserve the service
      // county on the source and limit each match to its verified report.
      // https://www.sanbernardinolafco.gov/files/c4a72cdc1/staff_report_item_9.pdf#page=47
      // https://www.sanbernardinolafco.gov/files/afed85930/2932_Staff_Report_YVWD.pdf#page=3
      let district;
      if (r.agency === "Hesperia Water District" && r.county === "San Bernardino" &&
          r.source_id === "hesperia-c440b65fb3c4" &&
          r.source_sha256 === "c440b65fb3c4f992db80637ee958dbc433b5ce788ac12288ee137e8013957133")
        district = "Hesperia County Water District";
      if (r.agency === "Yucaipa Valley Water District" && r.county === "Riverside" &&
          r.source_id === "calimesa-116463060452" &&
          r.source_sha256 === "1164630604522f61bc5e533fbc554a5fe75583bdb0b339c67ea1eca1a81d501b")
        district = r.agency;
      if (district) {
        const target = index.get(key("San Bernardino", type, districtName(district, false)));
        if (target?.cls === "special" && target.name === district) a = target;
      }
    }
    if (!a) {
      const id = key(r.county, type, r.agency);
      if (!extra.has(id)) extra.set(id, {name:r.agency, cls:"other", county:r.county, type, publishers:new Set(),
        documents:new Set(), rates:0, dated:0, latest:"", years:new Map()});
      a = extra.get(id);
    }
    if (!matchesProgramAuthority(r)) continue;
    // Preserve raw issuer types for subtype-filtered roster results, without
    // changing the canonical record's type or the source row classification.
    if (municipal && a.type !== type) (a.sourceEntityTypes ??= new Set()).add(type);
    const program = noteProgramEvidence(a, r);
    a.publishers.add(r.agency);
    if (r.source_sha256) a.documents.add(r.source_sha256);
    if (r.review_status !== "verified" || r.rate == null || String(r.rate).trim() === "") continue;
    // A verified transcription of a proposal or study limit is useful evidence,
    // but cannot establish an adopted or reported charge, even if dated.
    if (r.rate_status === "proposed") a.proposals = (a.proposals || 0) + 1;
    if (r.rate_status === "maximum_justified") a.studyLimits = (a.studyLimits || 0) + 1;
    if (r.rate_status !== "adopted" && r.rate_status !== "reported") continue;
    const areaOnly = acreageRate(r);
    if (areaOnly) a.parklandFactors = (a.parklandFactors || 0) + 1;
    else {
      a.rates++;
      // Count distinct source labels on the same verified, in-scope rows.
      // An issuer with no printed unit has no unit count.
      if (r.fee_program) (a.ratePrograms ??= new Set()).add(r.fee_program);
      if (r.purpose_category) (a.ratePurposes ??= new Set()).add(r.purpose_category);
      if (r.unit_as_printed) (a.rateUnits ??= new Set()).add(r.unit_as_printed);
    }
    // An exact, row-scoped current issuer listing can corroborate a reported
    // numeric rate without turning it into an adopted instrument. Bare
    // historical reports and formula-only rows do not establish current rates.
    const reported = r.rate_status === "reported";
    if (reported && areaOnly) continue;
    const start = r.effective_date, end = r.end_date;
    const label = r.date_as_printed || "";
    // Resolution 7082 (4/15/2026) adopts the July 1 annual ENR-CCI
    // adjustment under Resolution 6163. The issuer listing observed 1/2/2027
    // still links the exact Exhibit A. A 2026 edition label is not a
    // calendar-year expiration. Credit only the explicit July-start FY,
    // leaving the printed date and unknown legal expiration unchanged.
    const reviewedJulyEdition = r.agency === "City of Los Banos" &&
      r.entity_type === "city" && r.county === "Merced" &&
      r.source_id === "los-banos-75ad868bd785" &&
      r.source_sha256 === "75ad868bd785a392992c902187d8785a2a0be69392e22eeb164659fb7156e320" &&
      r.official_source_url === "https://losbanos.org/wp-content/uploads/2026/07/Fee-Table-2026.pdf" &&
      String(r.physical_pdf_page) === "1" &&
      r.rate_status === "adopted" && start === "2026-07-01" && !end &&
      label === "2026 Adjusted Development Impact Fees • July 1, 2026" &&
      String(r.adopting_instrument || "").startsWith("City Council Resolution No. 7082, approved April 15, 2026.") ? 2026 : null;
    // The verified transition crosses a calendar year but has no printed
    // fiscal expiry. Confirm this FY only; later evidence is required.
    const placervilleTim = placervilleTimTransition(r);
    const transitionFY = placervilleTim && today >= "2027-01-01" && today <= "2027-06-30" ? 2026 : null;
    const calendar = reviewedJulyEdition == null && transitionFY == null ? calendarEdition(label, start, end) : null;
    const printedPeriod = transitionFY ?? reviewedJulyEdition ?? printedFiscalYear(label);
    const snapshot = scheduleSnapshot(label, today, r.applicability_conditions);
    const currentHeld = currentRateHold(r, today);
    const candidates = listings.get(JSON.stringify([r.agency, r.source_id, r.source_sha256, r.official_source_url])) || [];
    const scopeMatches = listing =>
      (a.cls === "municipal" || (a.cls === "special" &&
        (a.name === r.agency || (a.name === r.agency + " (" + r.county + ")" &&
          (a.names || []).includes(r.agency)) || (westValley && a.name === westValleyName)) &&
        a.type === r.entity_type && a.county === r.county &&
        Array.isArray(listing.schedule_row_ids) && listing.schedule_row_ids.length > 0)) &&
      yearOf(listing.observed_date) === fy &&
      (!reported || (Array.isArray(listing.schedule_row_ids) && listing.schedule_row_ids.includes(r.schedule_row_id))) &&
      (listing.schedule_row_ids == null ||
        (Array.isArray(listing.schedule_row_ids) && listing.schedule_row_ids.includes(r.schedule_row_id))) &&
      (listing.fee_program == null || listing.fee_program === r.fee_program) &&
      (listing.required_page == null || String(listing.required_page) === String(r.physical_pdf_page)) &&
      (listing.required_effective_date == null ||
        (ISO_DATE.test(listing.required_effective_date) && start === listing.required_effective_date)) &&
      (!start || start <= listing.observed_date) && (!end || end >= today) &&
      (calendar == null || calendar === Number(today.slice(0,4))) &&
      (printedPeriod == null || printedPeriod === fy);
    const listing = !currentHeld && candidates.find(listing =>
      (listing.valid_through == null || today <= listing.valid_through) && scopeMatches(listing));
    const confirmed = Boolean(listing);
    // Expiration of the observation is not expiration of the underlying fee.
    // Require the same exact issuer/source/row and date guards otherwise used
    // for current rates. Do not mark legally ended, held, or out-of-period
    // rows as eligible for re-observation on this basis.
    const prior = !confirmed && !currentHeld && !areaOnly && candidates.find(listing =>
      listing.valid_through != null && today > listing.valid_through && scopeMatches(listing));
    if (prior) {
      a.recheckRates = (a.recheckRates || 0) + 1;
      (a.recheckListings ??= new Map()).set(JSON.stringify([r.source_id,prior.url,prior.observed_date,prior.capture_sha256]),prior);
    }
    if (confirmed) {
      if (!a.confirmations) a.confirmations = new Map();
      // Preserve distinct contributing captures, not just the last row's scope.
      const listingKey = JSON.stringify([r.source_id, listing.url, listing.observed_date, listing.capture_sha256]);
      a.confirmations.set(listingKey, listing);
      if (reported) (a.reportedConfirmations ??= new Set()).add(listingKey);
      if (areaOnly) {
        a.confirmedParkland = (a.confirmedParkland || 0) + 1;
        continue;
      }
      a.years.set(fy, "p");
      a.dated++; program.currentRates++; if (r.schedule_row_id) currentRows?.add(r.schedule_row_id);
    }
    // The dated/adoption fallback below is for adopted charges only. Reported
    // rates can count solely through the already guarded current observation.
    if (reported || areaOnly) continue;
    if (calendar != null && (!start || start <= today) && calendar <= Number(today.slice(0,4))) {
      if (start && start > a.latest) a.latest = start;
      for (const y of [calendar - 1, calendar]) {
        if (y < fy - 4 || y > fy || (start && yearOf(start) > y) || (end && yearOf(end) < y)) continue;
        if (y === fy && (calendar !== Number(today.slice(0,4)) || (end && end < today))) continue;
        const status = y === fy && currentHeld ? "h" : "p";
        if (a.years.get(y) !== "p") a.years.set(y, status);
        if (y === fy && status === "p" && !confirmed) { a.dated++; program.currentRates++; if (r.schedule_row_id) currentRows?.add(r.schedule_row_id); }
      }
      continue;
    }
    const printed = snapshot ? yearOf(snapshot) : printedPeriod;
    const year = start ? yearOf(start) : printed ?? (validQuarter(r.date_as_printed, end, today) ? fy : null);
    if (year == null || start > today || year > fy) continue;
    if (start && start > a.latest) a.latest = start;
    const last = Math.min(fy, end ? yearOf(end) : Math.max(year, printed ?? year));
    for (let y = Math.max(year, fy - 4); y <= last; ++y) {
      if (y === fy && end && end < today) continue;
      if (!end && y !== year && y !== printed) continue;
      const status = (y === fy && currentHeld) || (start && !end && printed !== y) ? "h" : "p";
      if (a.years.get(y) !== "p") a.years.set(y, status);
      if (y === fy && status === "p" && !confirmed) { a.dated++; program.currentRates++; if (r.schedule_row_id) currentRows?.add(r.schedule_row_id); }
    }
  }
  if (currentEvidenceUnavailable) for (const a of [...records, ...extra.values()]) a.currentEvidenceUnavailable = true;
  return { fy, records, extra: [...extra.values()] };
}
