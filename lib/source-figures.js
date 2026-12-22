// The document drawer lists evidence occurrences, not canonical figure groups.
export function sourceFigureOccurrences(figures, source, requestedPage) {
  const validPage = (n) => Number.isInteger(n) && n > 0 && (!source._pages || n <= source._pages);
  const occurrences = [];
  for (const figure of figures) {
    for (const row of figure.rows) {
      if (row.source_id !== source.source_id) continue;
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
  const resolvePage = (requested) => validPage(requested) ? requested : occurrences[0]?.page || 1;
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
