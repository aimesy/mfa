import { readFileSync } from "node:fs";

export function mergeSchoolDuplicates(d, review) {
  for (const {agency, county, code, aliasID, rosterID, aliasType} of review.schoolDuplicates || []) {
    const filing = review.schoolFilings?.[code];
    if (!/^\d{7}$/.test(code) || aliasID !== "cde-cd-" + code || rosterID !== code + "0000000" ||
        filing?.agency !== agency || filing.county !== county || filing.type === aliasType)
      throw Error("Invalid school identity for " + agency);
    const matching = type => d.agencies.filter(a => a[0] === agency && d.classes[a[1]].key === "school" &&
      d.counties[a[3]] === county && d.types[a[2]] === type);
    const aliases = matching(aliasType);
    if (!aliases.length) continue;
    const canonical = matching(filing.type);
    const [alias] = aliases, [row] = canonical;
    if (aliases.length !== 1 || canonical.length !== 1 || alias[6] || row[6])
      throw Error("Conflicting school duplicate for " + agency);
    row[4] |= alias[4];
    row[5] |= alias[5];
    if (alias[7]) row[7] = [...new Set([...(row[7] || []), ...alias[7]])];
    d.agencies.splice(d.agencies.indexOf(alias), 1);
    const skipped = d.classes[row[1]].left_out;
    let entry = skipped.find(x => x.label === "Merged duplicates");
    if (!entry) skipped.push(entry = {label:"Merged duplicates", count:0});
    entry.count++;
  }
}

export function applyReviewed(d, review = JSON.parse(readFileSync(new URL("reviewed-reports.json", import.meta.url)))) {
  mergeSchoolDuplicates(d, review);
  const find = (name, group, county, type) => {
    const rows = d.agencies.filter(a => a[0] === name && d.classes[a[1]].key === group &&
      (county === undefined || d.counties[a[3]] === county) && (type === undefined || d.types[a[2]] === type));
    if (rows.length !== 1) throw Error("Ambiguous or unknown agency " + name);
    return rows[0];
  };
  const bit = fy => {
    const i = d.years.indexOf(fy);
    if (i < 0) throw Error("Unknown fiscal year " + fy);
    return 1 << i;
  };
  // Correct misattributed provisional documents only in the reviewed inventory snapshot.
  for (const r of [...(review.misfiledSchoolReports || []), ...(review.misfiledReports || [])]) {
    if (r.inventory !== d.inventory_utc) continue;
    const group = r.group ?? "school";
    const held = find(r.agency, group, r.county);
    const recipient = find(r.recipient, group, r.recipientCounty ?? r.county);
    if (recipient === held) throw Error("Conflicting report recipient");
    for (const year of r.years) {
      const mask = bit(year);
      if (!(held[5] & mask)) held[4] &= ~mask;
    }
  }
  const extensionReports = [];
  d.accountReports = [];
  for (const r of review.reports) {
    const a = find(r.agency, r.group, r.county);
    for (const fy of r.processed || []) {
      // A separately reviewed district report may be newer than the district roster.
      // Never extend the inventory or credit other districts for this one filing.
      if (r.group === "special" && r.county && r.names?.length && fy === review.municipalExtension?.year) {
        extensionReports.push([a, fy]);
      } else a[5] |= bit(fy);
    }
    for (const fy of r.held || []) a[4] |= bit(fy);
    a[4] |= a[5];
    if (r.accountReports) {
      const {label, pages} = r.accountReports;
      const entries = Object.entries(pages);
      if (!label || a[6] || !entries.length || entries.some(([fy, [id, page]]) =>
        !r.processed?.includes(fy) || !/^[a-zA-Z0-9_-]+$/.test(id) || !Number.isSafeInteger(page) || page < 1)) {
        throw Error("Invalid account report for " + r.agency);
      }
      d.accountReports.push({agency:r.agency, group:r.group, county:r.county, label, pages});
    }
    if (r.names) a[7] = [...new Set([...(a[7] || []), ...r.names])];
  }
  // The inventory may attach an independent school district to the city
  // with the same geographic name. Preserve the district's own release links.
  for (const a of d.agencies) {
    if (d.classes[a[1]].key !== "municipal" || !a[7]) continue;
    a[7] = a[7].filter(name => !/\bSchool District$/i.test(name));
    if (!a[7].length) delete a[7];
  }
  for (const r of review.noApplicableFees || []) {
    const a = find(r.agency, "municipal");
    if (!a[4] && !a[5] && r.source && d.years.every(y => y >= "2014-15" && y <= "2024-25")) a[6] = 1;
  }
  d.districtLedgerYears = {};
  for (const {agency, group, county, ledgerYears} of review.reports) {
    if (ledgerYears === undefined) continue;
    const row = find(agency, group, county);
    if (group !== "special" || !county || row[6] || !Array.isArray(ledgerYears) || !ledgerYears.length ||
        new Set(ledgerYears).size !== ledgerYears.length || Object.hasOwn(d.districtLedgerYears, agency) ||
        d.agencies.filter(a => a[0] === agency && d.classes[a[1]].key === group).length !== 1) {
      throw Error("Invalid district ledger for " + agency);
    }
    for (const fy of ledgerYears) {
      row[4] |= bit(fy);
      row[5] |= bit(fy);
    }
    d.districtLedgerYears[agency] = ledgerYears;
  }
  d.ledgerYears = {};
  for (const [agency, years] of Object.entries(review.ledgerYears || {})) {
    const a = find(agency, "municipal");
    if (a[6] || !years.length || new Set(years).size !== years.length) throw Error("Invalid ledger years for " + agency);
    for (const fy of years) {
      a[4] |= bit(fy);
      a[5] |= bit(fy);
    }
    d.ledgerYears[agency] = years;
  }
  d.reviewed_release = review.commit;
  d.nonposting = [];
  for (const r of review.nonposting) {
    const a = find(r.agency, "municipal");
    const held = Boolean(a[4] & bit(r.year));
    // Confirm the specific report and year with the custodian, then independently
    // check the website and meeting archive. Never infer this from missing bits.
    if (a[6] || !r.custodianConfirmation?.trim() || !r.websiteReview?.trim() ||
        !r.archiveReview?.trim() || r.online !== false || !/^\d{4}-\d\d-\d\d$/.test(r.checked) ||
        held !== Boolean(r.praReport) || d.nonposting.some(x => x.agency === r.agency && x.year === r.year))
      throw Error("Inconsistent nonposting review for " + r.agency);
    d.nonposting.push({agency:r.agency, year:r.year, checked:r.checked, pra:held});
  }
  d.controllerYears = {};
  d.controllerOnly = {};
  for (const [name, years] of Object.entries(review.controllerYears || {})) {
    const a = find(name, "municipal");
    if (a[6] || !Object.keys(years).length) throw Error("Invalid state filing for " + name);
    const only = {};
    for (const [fy, kind] of Object.entries(years)) {
      if (!["impact", "capital", "utility"].includes(kind)) throw Error("Unknown fee category");
      const mask = bit(fy);
      if (!(a[5] & mask)) only[fy] = kind;
      a[4] |= mask;
      a[5] |= mask;
    }
    d.controllerYears[name] = Object.keys(years);
    if (Object.keys(only).length) d.controllerOnly[name] = only;
  }
  for (const [name, years] of Object.entries(review.controllerSupplement || {})) {
    if (!find(name, "municipal")[6] || !years.length) throw Error("Unexpected supplementary filing");
    years.forEach(bit);
    d.controllerYears[name] = years;
  }
  for (const [name, county] of Object.entries(review.districtCounties || {})) {
    const row = find(name, "special");
    const id = d.counties.indexOf(county);
    if (id <= 0 || (row[3] && row[3] !== id)) throw Error("District county conflict for " + name);
    row[3] = id;
  }
  // These historical district identities predate the whole coverage window.
  // Resolve them before any filing or alias receives an array index.
  if (review.sewer2810) {
    const rows = review.sewer2810;
    if (rows.length !== 9 || rows.some((r, i) => r.entity_id !== "2810" || r.fiscal_year !== d.years[i] ||
      !/^https:\/\/bythenumbers\.sco\.ca\.gov\/d\/\w{4}-\w{4}$/.test(r.source_url) ||
      !/^\d+$/.test(r.value_usd))) throw Error("Invalid Sacramento ID 2810 filing");
    const original = find("Sacramento Area Sewer District (SacSewer)", "special", "Sacramento");
    const regional = find("Sacramento Regional County Sanitary (Sacramento)", "special", "Sacramento");
    const former = review.districtFilings["2810-2015"], successor = review.districtFilings["5850-2015"];
    // The name SacSewer occurs on both sides of the reorganization. Bind by filer ID.
    if (review.districtFilings["5850-2023"] || former.years.length !== rows.length ||
        rows.some((r,i) => r.fiscal_year !== former.years[i] || r.county !== "Sacramento" ||
          r.reported_name !== "Sacramento Area Sewer District") ||
        !successor.years.includes("2022-23") || original[4] || original[5] || regional[4] || regional[5] ||
        !review.sewerSources?.length || review.sewerSources.some(s =>
          !s.url.startsWith("https://agendanet.saccounty.gov/LAFCo/Documents/") || !/^[0-9a-f]{64}$/.test(s.sha256)))
      throw Error("Conflicting Sacramento sewer filing series");
    original[0] = former.agency;
    regional[0] = successor.agency;
    d.sewerSources = review.sewerSources;
    d.sewer2810 = rows;
  }
  const archive = review.historicalSchools;
  if (archive) {
    const cutoff = d.years[0].slice(0, 4) + "-07-01";
    const earlier = date => /^\d{4}-\d{2}-\d{2}$/.test(date) && date < cutoff;
    if (!archive.source || !/^[a-f0-9]{64}$/.test(archive.sha256) ||
        JSON.stringify(archive.years) !== JSON.stringify(d.years)) throw Error("School directory scope changed");
    const seen = new Set();
    for (const r of archive.districts) {
      const row = find(r.agency, "school", r.county, r.type);
      const noCampuses = r.campuses === 0 && r.lastCampus === "" &&
        r.rosterID === r.code + "0000000" && r.registersChecked === d.years.length;
      if (row[4] || row[5] || row[6] || row[7]?.length || d.types[row[2]] !== r.type ||
          !["Merged","Closed"].includes(r.status) || !earlier(r.updated) || (!noCampuses &&
          (!earlier(r.lastCampus) || !Number.isInteger(r.campuses) || r.campuses < 1)) || !/^\d{7}$/.test(r.code) ||
          seen.has(r.code) || review.schoolFilings?.[r.code]) throw Error("Conflicting historical school " + r.agency);
      seen.add(r.code);
      d.agencies.splice(d.agencies.indexOf(row), 1);
    }
    d.classes.find(c => c.key === "school").left_out.push({
      label: "Closed or merged before the coverage period", count: seen.size
    });
    d.historicalSchools = archive;
  }
  // Match the education and special district inventories before assigning filing indexes.
  if (review.sharedRoster) {
    const {sources, matches} = review.sharedRoster;
    const used = new Set();
    for (const m of matches) {
      const school = find(m.agency, "school", m.county);
      const special = find(m.agency, "special", m.county);
      const omit = m.keep === "school" ? special : school;
      const source = sources[m.source];
      if (!m.county || !["special", "school"].includes(m.keep) ||
          d.types[school[2]] !== m.schoolType || d.types[special[2]] !== m.specialType ||
          omit[4] || omit[5] || omit[6] || omit[7]?.length ||
          !/^\d+$/.test(m.controllerID) || used.has(m.controllerID) ||
          !source?.sheet || !/^[a-f0-9]{64}$/.test(source.sha256) ||
          !/^[a-z0-9]{4}-[a-z0-9]{4}$/.test(m.source) ||
          source.url !== "https://bythenumbers.sco.ca.gov/d/" + m.source ||
          !Number.isInteger(m.row) || m.row < 2) throw Error("Conflicting roster entry for " + m.agency);
      used.add(m.controllerID);
      d.agencies.splice(d.agencies.indexOf(omit), 1);
      const skipped = d.classes[omit[1]].left_out;
      let entry = skipped.find(e => e.label === "Recorded on another roster");
      if (!entry) skipped.push(entry = {label:"Recorded on another roster", count:0});
      entry.count++;
    }
    d.sharedRoster = review.sharedRoster;
  }
  // Resolve confirmed duplicate names before assigning numeric filing indexes.
  const aliases = new Map();
  if (review.sewer2810) {
    aliases.set(find(review.districtFilings["2810-2015"].agency, "special", "Sacramento"), ["Sacramento Area Sewer District (SacSewer)"]);
    aliases.set(find(review.districtFilings["5850-2015"].agency, "special", "Sacramento"), ["Sacramento Regional County Sanitary (Sacramento)", "Sacramento Area Sewer District (SacSewer)"]);
  }
  for (const {alias, agency, county, aliasCounty, controllerID, program, report, website} of review.districtAliases || []) {
    const previous = find(alias, "special", aliasCounty);
    const current = find(agency, "special", county);
    if (previous === current || aliases.has(previous) || previous[6] !== current[6] ||
        (aliasCounty && aliasCounty !== county) ||
        !(/^\d+$/.test(controllerID || "") || (program && report && website))) {
      throw Error("Invalid district alias " + alias);
    }
    current[4] |= previous[4];
    current[5] |= previous[5];
    if (previous[7]?.length) current[7] = [...new Set([...(current[7] || []), ...previous[7]])];
    aliases.set(current, [...(aliases.get(current) || []), alias]);
    d.agencies.splice(d.agencies.indexOf(previous), 1);
    const cls = d.classes[current[1]];
    let merged = cls.left_out.find(x => x.label === "Merged duplicates");
    if (!merged) cls.left_out.push(merged = {label: "Merged duplicates", count: 0});
    merged.count++;
  }
  if (aliases.size) d.districtAliases = Object.fromEntries(
    [...aliases].map(([row, names]) => [d.agencies.indexOf(row), names])
  );
  // Resolve each state filer once. A district name can recur within a county.
  for (const [group, field, pattern] of [
    ["school", "schoolFilings", /^\d{7}$/],
    ["special", "districtFilings", /^\d+-\d{4}$/]
  ]) {
    d[field] = {};
    const rowsByDistrict = new Map();
    d.agencies.forEach((a, index) => {
      if (!review[field] || d.classes[a[1]].key !== group) return;
      const key = JSON.stringify([a[0],d.counties[a[3]],d.types[a[2]]]);
      rowsByDistrict.set(key, rowsByDistrict.has(key) ? -1 : index);
    });
    for (const [code, {agency, county, type, years, utility, balance, opening}] of Object.entries(review[field] || {})) {
      const index = rowsByDistrict.get(JSON.stringify([agency,county,type]));
      if (!pattern.test(code) || !(index >= 0) || d[field][index] || d.agencies[index][6] ||
          !Array.isArray(years) || !years.length || new Set(years).size !== years.length) {
        throw Error("Unresolved district filing " + code);
      }
      const row = d.agencies[index];
      const mask = years.reduce((sum, year) => sum | bit(year), 0);
      d[field][index] = {code, mask, only: mask & ~row[5]};
      for (const [key, list] of Object.entries({balance, opening})) {
        if (!list) continue;
        if (group !== "school" || !Array.isArray(list) || list.some(y => !years.includes(y)) ||
            new Set(list).size !== list.length || (key === "opening" && list.some(y => balance?.includes(y)))) {
          throw Error("Invalid school balance years");
        }
        d[field][index][key] = list.reduce((sum, y) => sum | bit(y), 0);
      }
      if (utility) {
        if (group !== "special" || utility.some(y => !years.includes(y))) throw Error("Invalid utility filing");
        d[field][index].utility = utility.reduce((sum, year) => sum | bit(year), 0);
      }
      row[4] |= mask;
      row[5] |= mask;
    }
  }
  // A common administration files once for both districts. Both rows
  // reference that single filing and never receive separate dollar amounts.
  for (const [code, {members, years}] of Object.entries(review.sharedSchoolFilings || {})) {
    if (!/^\d{7}$/.test(code) || review.schoolFilings?.[code] || members.length !== 2 ||
        new Set(members.map(r => r.directoryCode)).size !== 2 || !years.length ||
        new Set(years).size !== years.length) throw Error("Invalid shared school filing " + code);
    const mask = years.reduce((m, year) => m | bit(year), 0);
    for (const r of members) {
      const row = find(r.agency, "school", r.county);
      const index = d.agencies.indexOf(row);
      if (!/^\d{7}$/.test(r.directoryCode) || r.directoryCode.slice(0,2) !== code.slice(0,2) ||
          r.county !== members[0].county || d.types[row[2]] !== r.type || row[6] ||
          d.schoolFilings[index]) throw Error("Shared filing conflict for " + r.agency);
      d.schoolFilings[index] = {code, mask, only: mask & ~row[5], shared: r.directoryCode};
      row[4] |= mask;
      row[5] |= mask;
    }
  }
  applySchoolLapses(d, review.schoolLapses);
  applySchoolReorganizations(d, review.schoolReorganizations);
  applyIncorporations(d, review.incorporations);
  applyNoFeeYears(d, review.noFeeYears);
  extendMunicipalYears(d, review);
  for (const [row, fy] of extensionReports) {
    row[4] |= bit(fy);
    row[5] |= bit(fy);
  }
  // These statements explain the scope of a schedule. They never establish
  // annual collections, an exemption, or a finding about online publication.
  const scheduleKeys = new Set();
  d.scheduleStatements = (review.scheduleStatements ?? []).map(r => {
    const matches = d.agencies.filter(a => a[0] === r.agency &&
      d.classes[a[1]].key === "municipal" && d.counties[a[3]] === r.county);
    const key = JSON.stringify([r.agency, r.county, r.source_id]);
    if (matches.length !== 1 || scheduleKeys.has(key) ||
        [r.label,r.detail,r.source_id,r.checked,r.url].some(v => typeof v !== "string" || !v.trim()) ||
        !/^[a-f0-9]{64}$/.test(r.source_sha256) || !/^\d{4}-\d{2}-\d{2}$/.test(r.checked) ||
        new URL(r.url).protocol !== "https:") throw Error("Invalid fee schedule statement for " + r.agency);
    scheduleKeys.add(key);
    return {...r};
  });

  // A partial record explains a gap. It never sets a coverage bit.
  const seen = new Set();
  d.openEvidence = (review.openEvidence ?? []).map(({agency, county, year, source, label, url, group = "municipal"}) => {
    const matches = d.agencies.filter(a => a[0] === agency &&
      d.classes[a[1]].key === group && d.counties[a[3]] === county);
    const key = JSON.stringify([group, agency, county, year, url]);
    const i = d.years.indexOf(year);
    if (!["municipal", "special"].includes(group) || matches.length !== 1 || i < 0 || seen.has(key) ||
        (group === "special" && year === d.municipalExtension?.year) ||
        [agency, county, source, label, url].some(v => typeof v !== "string" || !v.trim()) ||
        new URL(url).protocol !== "https:")
      throw Error("Invalid open evidence for " + agency);
    const [a] = matches;
    const before = group === "municipal" ? (d.incorporations.find(r => r.agency === agency)?.before || 0) : 0;
    if (a[6] || ((before | (group === "municipal" ? a[4] : 0) | a[5]) & (1 << i)) ||
        group === "municipal" && d.noFeeYears.some(r => r.agency === agency && r.years.includes(year)) ||
        group === "municipal" && d.nonposting.some(r => r.agency === agency && r.year === year))
      throw Error("Resolved year still has open evidence for " + agency + " " + year);
    seen.add(key);
    return {agency, county, year, source, label, url, ...(group === "special" ? {group} : {})};
  });
  return d;
}

// Exclude complete fiscal years only. The same CDE code can have both
// formation and closure notices, sometimes in the same fiscal year.
function applySchoolReorganizations(d, reviews = []) {
  d.schoolReorganizations = {};
  const seen = new Map();
  for (const r of reviews) {
    const {code, county, agency, type, effective, status, source, archiveURL, years} = r;
    const matches = d.agencies.filter(a => a[0] === agency && d.classes[a[1]].key === "school" &&
      d.types[a[2]] === type && d.counties[a[3]] === county);
    const index = d.agencies.indexOf(matches[0]);
    const prior = d.schoolReorganizations[index];
    const opened = status === "New";
    const date = new Date(effective);
    const notice = /^https:\/\/www\.cde\.ca\.gov\/ds\/si\/ds\/reorg(\d\d)(\d\d)\.asp$/.exec(source);
    const start = Number("20" + notice?.[1]);
    // June closures may appear in the following school year's notice.
    const earliest = start + (opened ? "-07-01" : "-06-01");
    const latest = (start + 1) + "-06-30";
    const archive = /^https:\/\/web\.archive\.org\/web\/\d{14}id_\/(?:https:\/\/www\.cde\.ca\.gov|http:\/\/www\.cde\.ca\.gov:80)(\/ds\/si\/ds\/reorg\d{4}\.asp)$/.exec(archiveURL);
    const expected = d.years.filter(y => opened ? (Number(y.slice(0,4)) + 1) + "-06-30" < effective :
      y.slice(0,4) + "-07-01" >= effective);
    if (matches.length !== 1 || !/^\d{7}$/.test(code) || !r.reportedName ||
        (seen.has(code) && seen.get(code) !== index) || d.schoolLapses[index] ||
        (prior && (prior.code !== code || prior.events.some(e => e.status === status ||
          (opened ? e.effective <= effective : e.effective >= effective)))) ||
        !["New","Closed"].includes(status) || !Number.isFinite(+date) || date.toISOString().slice(0,10) !== effective ||
        !notice || start + 1 !== Number("20" + notice[2]) || effective < earliest || effective > latest ||
        (archiveURL !== undefined && (!archive || "https://www.cde.ca.gov" + archive[1] !== source)) ||
        (d.schoolFilings[index] && d.schoolFilings[index].code !== code) ||
        !expected.length || JSON.stringify(years) !== JSON.stringify(expected))
      throw Error("Invalid school reorganization for " + agency);
    const mask = years.reduce((m, y) => m | (1 << d.years.indexOf(y)), 0);
    const [row] = matches;
    if (row[6] || ((row[4] | row[5]) & mask)) throw Error("Conflicting school reorganization for " + agency);
    seen.set(code, index);
    const entry = prior || {code, events:[], before:0, after:0};
    entry[opened ? "before" : "after"] = mask;
    entry.excluded = entry.before | entry.after;
    if (opened) entry.events.unshift(r);
    else entry.events.push(r);
    d.schoolReorganizations[index] = entry;
  }
}

// A lapsed LEA can still file closing balances. Keep its final register
// year and exclude only later fiscal years covered by the directory review.
function applySchoolLapses(d, reviews = []) {
  d.schoolLapses = {};
  const seen = new Set();
  for (const r of reviews) {
    const {agency, county, type, code, lapsed, finalRegister, years} = r;
    const matches = d.agencies.filter(a => a[0] === agency && d.classes[a[1]].key === "school" &&
      d.counties[a[3]] === county && d.types[a[2]] === type);
    const index = d.agencies.indexOf(matches[0]);
    const filing = d.schoolFilings[index];
    const date = new Date(lapsed);
    const stamp = /\(lapsed (\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})\)$/i.exec(r.lastLEAName);
    const registerDate = stamp && [stamp[3].padStart(4, "20"), stamp[1].padStart(2, "0"), stamp[2].padStart(2, "0")].join("-");
    const suffix = finalRegister?.slice(2).replace("-", "");
    const expected = d.years.filter(fy => fy > finalRegister && fy.slice(0, 4) + "-07-01" >= lapsed);
    if (matches.length !== 1 || !/^\d{7}$/.test(code) || seen.has(code) || d.schoolLapses[index] ||
        (filing && (filing.shared || filing.code !== code)) ||
        (r.rosterID === code ? type !== "regional_occupational_program_jpa" || agency !== r.lastLEAName :
          r.rosterID !== code + "0000000" || !["Closed", "Merged"].includes(r.directoryStatus)) ||
        !Number.isFinite(+date) || date.toISOString().slice(0,10) !== lapsed || registerDate !== lapsed ||
        lapsed > (Number(finalRegister?.slice(0, 4)) + 1) + "-06-30" ||
        !d.years.includes(finalRegister) || !expected.length || JSON.stringify(years) !== JSON.stringify(expected) ||
        r.archiveURL !== "https://www3.cde.ca.gov/fiscal-downloads/sacs_data/" + finalRegister + "/sacs" + suffix + ".exe" ||
        ![r.archiveSHA256, r.databaseSHA256].every(hash => /^[a-f0-9]{64}$/.test(hash)))
      throw Error("Invalid school lapse for " + agency);
    const after = years.reduce((bits, fy) => bits | (1 << d.years.indexOf(fy)), 0);
    const [row] = matches;
    if (row[6] || ((row[4] | row[5]) & after)) throw Error("Conflicting school lapse for " + agency);
    seen.add(code);
    d.schoolLapses[index] = {...r, after};
  }
}

// Exclude only complete fiscal years before a city existed. Never move its
// predecessor's records, or hide an existing figure or posting finding.
export function applyIncorporations(d, reviews = []) {
  d.incorporations = [];
  for (const r of reviews) {
    const rows = d.agencies.filter(a => a[0] === r.agency &&
      d.classes[a[1]].key === "municipal" && d.counties[a[3]] === r.county);
    const date = new Date(r.date);
    if (rows.length !== 1 || d.types[rows[0][2]] !== "city" || !r.source?.trim() ||
        !Number.isFinite(+date) || date.toISOString().slice(0, 10) !== r.date ||
        d.incorporations.some(entry => entry.agency === r.agency))
      throw Error("Invalid incorporation review for " + r.agency);
    const before = d.years.reduce((mask, fy, i) =>
      (Number(fy.slice(0, 4)) + 1) + "-06-30" < r.date ? mask | (1 << i) : mask, 0);
    const a = rows[0];
    if (a[6] || ((a[4] | a[5]) & before) || before === (1 << d.years.length) - 1 ||
        d.nonposting.some(x => x.agency === r.agency && (before & (1 << d.years.indexOf(x.year)))))
      throw Error("Conflicting incorporation review for " + r.agency);
    d.incorporations.push({...r, before});
  }
}

// The inventory matched these release rows to namesakes in another county or school district.
// Change only records whose published county, name, year and ID all agree.
export function reconcilePublishedCounties(inventory) {
  const matches = [
    // CDE lists two identically named Kern districts. The elementary record
    // was marked Merged by 1999-06-24. Both filings are for the unified district.
    ["15636360000000", "15739080000000", "McFarland Unified", "Kern", "Kern", {
      "2022-23":"s5r157-b851259b6951669c-2022-23-fees",
      "2023-24":"s5r157-5593e17c3c069f02-2023-24-fees"
    }, "McFarland Unified School District"],
    ["21653260000000", "15634610000000", "Fairfax Elementary", "Marin", "Kern", {
      "2024-25":"annual-0a91f156be57332d85-c8e1f51ef9935c"
    }],
    ["lane:lafco:56d0d630c414022857fc", "ca:sco_ftr:name:2251c88b0913193a8d47f386", "West Bay Sanitary District", "Santa Clara", "San Mateo", {
      "2020-21":"s4r268c-e8601d3837e7557f-connection-fees-2020-21",
      "2021-22":"s4r268c-e8601d3837e7557f-connection-fees",
      "2022-23":"s4r268c-d26ab23c1b595494-connection-fees",
      "2023-24":"s4r268c-c0c7ed4de1a56af3-connection-fees"
    }]
  ];
  for (const [from, to, name, origin, county, years, publishedName = name] of matches) {
    const src = inventory[from], dest = inventory[to];
    for (const [fy,id] of Object.entries(years)) {
      const entries = src?.published_records?.[fy];
      const item = entries?.find(r => r.record_id === id);
      if (!item) continue;
      if (src.county !== origin || dest?.county !== county || src.agency_name !== name ||
          ![name, name + " (" + county + ")"].includes(dest.agency_name) ||
          item.file !== "reported-fee-collections.csv" || item.row?.record_id !== id ||
          (origin === county && (src.status !== "Merged" || src.agency_type !== "elementary_school_district" ||
            dest.agency_type !== "unified_school_district")) ||
          item.row.receiving_entity !== publishedName || item.row.county !== county ||
          item.row.fiscal_year !== fy) throw Error("Conflicting filing " + id);
      const target = (dest.published_records[fy] ??= []);
      if (!target.some(r => r.record_id === id)) target.push(item);
      if (!dest.published_years.includes(fy)) dest.published_years.push(fy);
      src.published_records[fy] = entries.filter(r => r.record_id !== id);
      if (!src.published_records[fy].length) {
        delete src.published_records[fy];
        src.published_years = src.published_years.filter(y => y !== fy);
        if (!src.held_annual[fy] && !src.annual_candidates.length)
          src.annual_years_held_provisional = src.annual_years_held_provisional.filter(y => y !== fy);
      }
    }
  }
}

// Keep new evidence when a provisional holding was misfiled or was not an annual report.
export function excludeMisfiledHoldings(inventory, review) {
  // One agency-year can hold reports from several other districts. Combine
  // only the reviewed hashes for that specific inventory entry and year.
  const exclusions = new Map();
  for (const r of [...review.misfiledSchoolReports, ...review.misfiledReports, ...(review.nonAnnualHoldings || [])]) {
    const entry = inventory[r.agencyID];
    if (!entry || entry.agency_name !== r.agency || (entry.county || "") !== r.county) continue;
    if (!exclusions.has(entry)) exclusions.set(entry, new Map());
    const years = exclusions.get(entry);
    for (const fy of r.years) {
      if (!years.has(fy)) years.set(fy, new Set());
      for (const hash of r.excludedHashes) years.get(fy).add(hash);
    }
  }
  for (const [entry, years] of exclusions) {
    if (entry.annual_candidates.length) continue;
    entry.annual_years_held_provisional = entry.annual_years_held_provisional.filter(fy => {
      const docs = entry.held_annual[fy];
      const excluded = years.get(fy);
      return !excluded || !docs?.length || entry.published_years.includes(fy) ||
        docs.some(doc => !excluded.has(doc.sha256));
    });
  }
}

// A dated response may cover just part of an agency's history. Check against
// all sources after merging the records, including state and ledger entries.
export function applyNoFeeYears(d, reviews = []) {
  d.noFeeYears = [];
  for (const {agency, county, years, source, links} of reviews) {
    const matches = d.agencies.filter(a => a[0] === agency &&
      d.classes[a[1]].key === "municipal" && d.counties[a[3]] === county);
    if (!county || matches.length !== 1 || !source?.trim() || !Array.isArray(years) ||
        !years.length || new Set(years).size !== years.length ||
        d.noFeeYears.some(r => r.agency === agency))
      throw Error("Invalid no-fee review for " + agency);
    const [a] = matches;
    const before = d.incorporations.find(r => r.agency === agency)?.before || 0;
    for (const year of years) {
      const i = d.years.indexOf(year);
      if (i < 0 || a[6] || ((before | a[4] | a[5]) & (1 << i)) ||
          d.nonposting.some(r => r.agency === agency && r.year === year))
        throw Error("Conflicting no-fee year for " + agency + " " + year);
    }
    if (links !== undefined && (!Array.isArray(links) || links.some(link =>
        typeof link?.label !== "string" || !link.label.trim() || typeof link.url !== "string" ||
        new URL(link.url).protocol !== "https:")))
      throw Error("Invalid no-fee evidence link for " + agency);
    d.noFeeYears.push({agency, county, years, source, ...(links && {links})});
  }
}

// The annual inventory still ends in 2024–25 for districts. Keep the
// additional municipal evidence separate until all historical masks are built.
export function extendMunicipalYears(d, review) {
  const extension = review.municipalExtension;
  if (!extension) return d;
  const {year, records} = extension;
  const prev = Number(d.years.at(-1).slice(0, 4));
  if (year !== (prev + 1) + "-" + String(prev + 2).slice(-2) || d.years.length >= 30)
    throw Error("Unexpected municipal fiscal year");
  const bit = 1 << d.years.length;
  const rows = d.agencies.filter(a => d.classes[a[1]].key === "municipal");
  const byName = new Map(rows.map(a => [a[0], a]));
  if (byName.size !== rows.length) throw Error("Ambiguous municipal names");
  // A response covering the original request cannot answer a later year.
  for (const a of rows.filter(a => a[6])) {
    const finding = review.noApplicableFees?.find(x => x.agency === a[0]);
    if (!finding?.source || a[4] || a[5]) throw Error("Missing historical evidence for " + a[0]);
    d.noFeeYears.push({agency:a[0], county:d.counties[a[3]], years:[...d.years], source:finding.source});
    a[6] = 0;
  }
  const seen = new Set();
  for (const r of records) {
    const a = byName.get(r.agency);
    if (!a || d.counties[a[3]] !== r.county || seen.has(r.agency) || !r.detail?.trim() ||
        !["collections","fund collections","other fund figures","ledger","open"].includes(r.status) ||
        (r.status === "ledger" && !r.ledger) ||
        ((r.status.endsWith("collections") || r.status === "other fund figures") !== Boolean(r.names?.length)))
      throw Error("Invalid annual evidence for " + r.agency);
    seen.add(r.agency);
    if (r.status !== "open") {
      a[4] |= bit;
      a[5] |= bit;
    }
    if (r.status === "collections") a[7] = [...new Set([...(a[7] || []), ...r.names])];
    if (r.ledger) (d.ledgerYears[r.agency] ??= []).push(year);
  }
  d.years.push(year);
  d.municipalExtension = extension;
  return d;
}
