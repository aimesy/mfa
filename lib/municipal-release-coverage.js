// Manifest-verified municipal-year release evidence. Deliberately separate
// from the PRA roster's historical harvested/processed/nonposting masks.
const statuses = new Set(["collections", "fund collections", "other fund figures", "impact", "open", "utility", "ledger", "no fees", "capital", "before"]);
export function municipalReleaseCoverage(index, roster, years, selectedNames, selectedYears) {
  if (!index || !Array.isArray(roster) || !Array.isArray(years)) return null;
  const names = new Set(roster);
  if (names.size !== roster.length || Object.keys(index).length !== names.size || Object.keys(index).some(n => !names.has(n))) return null;
  if (new Set(years).size !== years.length || years.length === 0 || selectedYears.some(y => !years.includes(y))) return null;
  const selected = new Set(selectedNames);
  if ([...selected].some(n => !names.has(n))) return null;
  const rows = selectedYears.map(year => ({year, applicable:0, collections:0, "fund collections":0, "other fund figures":0, impact:0, open:0, utility:0, ledger:0, "no fees":0, capital:0, before:0}));
  // Validate the complete snapshot before reporting any scoped statistic.
  for (const name of names) {
    const entry = index[name];
    if (!entry || !Array.isArray(entry.names) || !entry.years || Object.keys(entry.years).length !== years.length) return null;
    for (const year of years) {
      const t = entry.years[year];
      if (!Array.isArray(t) || t.length !== 6 || !Array.isArray(t[0]) || !Array.isArray(t[1]) || !Array.isArray(t[2]) || typeof t[4] !== "boolean" || !statuses.has(t[5])) return null;
      if (t[5] === "collections" && t[0].length === 0 || t[5] === "fund collections" && t[1].length === 0) return null;
    }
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
