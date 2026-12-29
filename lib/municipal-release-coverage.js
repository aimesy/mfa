// Manifest-verified municipal-year release evidence. Deliberately separate
// from the PRA roster's historical harvested/processed/nonposting masks.
const statuses = new Set(["collections", "fund collections", "other fund figures", "impact", "open", "utility", "ledger", "no fees", "capital", "before"]);
const record = value => value && typeof value === "object" && !Array.isArray(value);
const nonemptyText = value => typeof value === "string" && Boolean(value.trim());
const namesList = value => Array.isArray(value) && value.every(nonemptyText) && new Set(value).size === value.length;
const fiscalYear = value => {
  if (typeof value !== "string" || !/^20\d{2}-\d{2}$/.test(value)) return false;
  return Number(value.slice(-2)) === (Number(value.slice(0,4)) + 1) % 100;
};
const evidenceKinds = new Set([null, "impact", "utility", "capital"]);
function validCell(t) {
  return Array.isArray(t) && t.length === 6 && t.slice(0,3).every(namesList) &&
    evidenceKinds.has(t[3]) && typeof t[4] === "boolean" && statuses.has(t[5]) &&
    (t[5] !== "collections" || t[0].length > 0) &&
    (t[5] !== "fund collections" || t[1].length > 0) &&
    (t[5] !== "other fund figures" || t[2].length > 0);
}

// Validate the complete shape before creating any alias lookup or summary.
// A duplicate release name cannot silently point at the last municipality.
export function municipalYearIndex(index, recentFrom) {
  if (!record(index) || !Object.keys(index).length) return null;
  const aliases = new Map();
  let years, open = 0, affected = 0;
  for (const [agency, entry] of Object.entries(index)) {
    if (!nonemptyText(agency) || !record(entry) || !namesList(entry.names) || !record(entry.years)) return null;
    const y = Object.keys(entry.years).sort();
    if (!years) {
      if (!y.length || y.some(v=>!fiscalYear(v)) ||
          y.some((v,i)=>i && Number(v.slice(0,4)) !== Number(y[i-1].slice(0,4))+1)) return null;
      years = y;
    }
    if (y.length !== years.length || y.some((v,i)=>v!==years[i] || !validCell(entry.years[v]))) return null;
    for (const name of entry.names) {
      if (aliases.has(name)) return null;
      aliases.set(name, {agency, years:entry.years});
    }
    const gaps = years.filter(v=>v>=recentFrom && entry.years[v][5]==="open");
    open += gaps.length;
    if (gaps.length) affected++;
  }
  return {aliases, years, summary:{open, affected}};
}

export function municipalReleaseCoverage(index, roster, years, selectedNames, selectedYears) {
  if (!Array.isArray(roster) || !Array.isArray(years) || !Array.isArray(selectedNames) || !Array.isArray(selectedYears)) return null;
  const validated = municipalYearIndex(index, "");
  if (!validated || validated.years.length !== years.length || validated.years.some(y=>!years.includes(y))) return null;
  const names = new Set(roster);
  if (names.size !== roster.length || Object.keys(index).length !== names.size || Object.keys(index).some(n => !names.has(n))) return null;
  if (new Set(years).size !== years.length || new Set(selectedYears).size !== selectedYears.length ||
      selectedYears.some(y => !years.includes(y))) return null;
  const selected = new Set(selectedNames);
  if ([...selected].some(n => !names.has(n))) return null;
  const rows = selectedYears.map(year => ({year, applicable:0, collections:0, "fund collections":0, "other fund figures":0, impact:0, open:0, utility:0, ledger:0, "no fees":0, capital:0, before:0}));
  for (const name of names) {
    const entry = index[name];
    if (!selected.has(name)) continue;
    for (const r of rows) {
      const status = entry.years[r.year][5]; r[status]++;
      if (status !== "before") r.applicable++;
    }
  }
  const total = {year:"All selected years"};
  for (const k of ["applicable", ...statuses]) total[k] = rows.reduce((n,r)=>n+r[k],0);
  for (const r of [...rows,total]) r.strict = r.collections + r["fund collections"];
  return {rows,total};
}
