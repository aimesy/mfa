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
