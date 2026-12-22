// The document drawer lists evidence occurrences, not canonical figure groups.
export function sourceFigureOccurrences(figures, source, requestedPage) {
  const validPage = (n) => Number.isInteger(n) && n > 0 && (!source._pages || n <= source._pages);
  const occurrences = [];
  for (const figure of figures) {
    for (const row of figure.rows) {
      if (row.source_id !== source.source_id) continue;
      if (source._docKey && source._docKey !== source.source_id && row.receiving_entity !== source.receiving_entity) continue;
      const page = row.source_pdf === source.source_pdf && validPage(row._page) ? row._page : null;
      occurrences.push({ figure, row, page });
    }
  }
  occurrences.sort((a, b) =>
    (a.page ?? Infinity) - (b.page ?? Infinity) ||
    (a.row.fee_program || a.figure.program).localeCompare(b.row.fee_program || b.figure.program) ||
    String(a.row.record_id || "").localeCompare(String(b.row.record_id || "")));
  const byPage = new Map();
  for (const occurrence of occurrences) {
    if (!occurrence.page) continue;
    if (!byPage.has(occurrence.page)) byPage.set(occurrence.page, []);
    byPage.get(occurrence.page).push(occurrence);
  }
  const accountPages = (source._accounts || []).flatMap(entry => entry.pages).filter(validPage);
  const resolvePage = (requested) => validPage(requested) ? requested : occurrences[0]?.page || accountPages[0] || 1;
  return {
    occurrences,
    onPage: (page) => byPage.get(page) || [],
    page: resolvePage(requestedPage),
    resolvePage,
  };
}

// A release PDF can be an extract. Only the publisher link uses the
// original packet page. Require the entire page map to match the extract.
export function publisherPage(source, page) {
  const n = Number(page);
  if (!Number.isSafeInteger(n) || n < 1) return null;
  const title = String(source?.publication_title || "");
  const suffix = / \/ packet pages? (.+)$/.exec(title);
  if (!suffix) return n;
  const count = Number(source._pages || source.physical_page_count);
  if (!Number.isSafeInteger(count) || n > count) return null;
  const range = /^(\d+)[–-](\d+)$/.exec(suffix[1]);
  if (range) {
    const first = Number(range[1]), last = Number(range[2]);
    return first > 0 && Number.isSafeInteger(last) && last - first + 1 === count ? first + n - 1 : null;
  }
  if (!/^\d+(?:, *\d+)*$/.test(suffix[1])) return null;
  const pages = suffix[1].split(",").map(Number);
  if (pages.length !== count || !pages.every((p, i) =>
      Number.isSafeInteger(p) && p > (i ? pages[i - 1] : 0))) return null;
  return pages[n - 1];
}

// Attach a small page directory to the exact version of the account CSV.
// A joint report can name multiple agencies in a single publication row.
// Only split where the index itself provides distinct recipient records.
export function attachAccountSources(model, directory, accountHash) {
  if (!accountHash || directory?.file_sha256 !== accountHash || !directory.documents) return false;
  const linked = [];
  for (const [id, doc] of Object.entries(directory.documents)) {
    const full = model.sourceById.get(id);
    if (!full || !doc.sha256 || doc.sha256 !== full.source_sha256 || !Array.isArray(doc.receivers) || !doc.receivers.length) return false;
    const seen = new Set();
    for (const entry of doc.receivers) {
      if (!entry?.name || seen.has(entry.name) || !Array.isArray(entry.pages) || !entry.pages.length ||
          !entry.pages.every(p => Number.isSafeInteger(p) && p > 0 && p <= full._pages) ||
          !Number.isSafeInteger(entry.records) || entry.records < 1 ||
          !Number.isSafeInteger(entry.primary) || entry.primary < 0 || entry.primary > entry.records) return false;
      seen.add(entry.name);
      if (full._whole) {
        const scoped = model.sourceById.get(id + "~" + entry.name);
        if (!scoped || scoped.source_sha256 !== doc.sha256 || scoped.receiving_entity !== entry.name) return false;
        linked.push([scoped, [entry]]);
      }
    }
    linked.push([full, doc.receivers]);
  }
  model.fundAgencies = new Set();
  for (const [src, entries] of linked) {
    for (const entry of entries) if (entry.primary) model.fundAgencies.add(entry.name);
    src._accounts = entries;
    src._fundRows = entries.reduce((n, entry) => n + entry.records, 0);
    // Joint filings do not inherit the geography of a single participant.
    const exact = entries.length === 1 && entries[0].name === src.receiving_entity && entries[0];
    if (exact) {
      if (!src.entity_type && exact.type) src.entity_type = exact.type;
      if (!src.county && exact.county) src.county = exact.county;
    }
    src._search += "\n" + entries.map(e => e.name).join("\n").toLowerCase();
  }
  return true;
}

export function sourceInventory(sources) {
  const files = new Map();
  for (const s of sources) {
    const key = s.source_sha256 || s.source_pdf || s.source_id;
    if (!files.has(key) || !files.get(key)) files.set(key, s._pages || 0);
  }
  return { files: files.size, pages: [...files.values()].reduce((n, count) => n + count, 0) };
}
