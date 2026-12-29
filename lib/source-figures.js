// A malformed manifest must not look like a valid release that omitted a
// directory. Duplicate paths cannot silently select the last entry.
export function manifestFiles(manifest) {
  if (!manifest || !Array.isArray(manifest.files) || !manifest.files.length ||
      (Object.hasOwn(manifest,"file_count") && manifest.file_count !== manifest.files.length))
    throw Error("Malformed release manifest");
  const files = new Map();
  let total = 0;
  for (const entry of manifest.files) {
    if (!entry || typeof entry.path !== "string" || !entry.path ||
        !/^[a-f0-9]{64}$/.test(entry.sha256 || "") ||
        !Number.isSafeInteger(entry.bytes) || entry.bytes < 0 || files.has(entry.path))
      throw Error("Malformed release manifest file entry");
    files.set(entry.path, entry);
    total += entry.bytes;
    if (!Number.isSafeInteger(total)) throw Error("Malformed release manifest total size");
  }
  if (Object.hasOwn(manifest,"total_bytes") && manifest.total_bytes !== total)
    throw Error("Malformed release manifest total size");
  return files;
}

// Earlier collection-only manifests genuinely lacked declared counts and
// sizes. Their present entries can still be verified, but an omission of
// schedule confirmation evidence cannot be certified from an uncounted index.
export function manifestDirectoryEntry(manifest,path,{requireCompleteIndex=false}={}) {
  const entry = manifest.files.get(path);
  if (entry) return entry;
  if (requireCompleteIndex && (!Number.isSafeInteger(manifest.file_count) ||
      !Number.isSafeInteger(manifest.total_bytes))) throw Error("Release manifest cannot verify omission of " + path);
  return null;
}

// Schedule inputs may be very large. Verify the single HTTP response's raw
// bytes (not decoded/re-encoded text), then decode only after integrity is
// established. A valid-shaped truncated response must never become known-empty.
export async function fetchManifestBoundText(manifest,path,fetchResponse) {
  const entry=manifestDirectoryEntry(manifest,path);
  const complete=Number.isSafeInteger(manifest.file_count)&&Number.isSafeInteger(manifest.total_bytes);
  // Historical complete manifests genuinely omitted later data files. Older
  // uncounted indexes can verify present entries, but cannot certify omission.
  if (!entry && complete) throw Error(`HTTP 404 reading ${path}`);
  const response=await fetchResponse(path);
  if (!response.ok) throw Error(`HTTP ${response.status} reading ${path}`);
  if (!entry) return response.text();
  const bytes=await response.arrayBuffer();
  if (bytes.byteLength!==entry.bytes) throw Error(`Unverified release file ${path}: byte count mismatch`);
  const digest=await crypto.subtle.digest("SHA-256",bytes);
  const sha=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,"0")).join("");
  if (sha!==entry.sha256) throw Error(`Unverified release file ${path}: SHA-256 mismatch`);
  return new TextDecoder().decode(bytes);
}

// These aliases belong to the named filings only. Preserve each source label
// on its original row so it remains searchable and available for export.
export function publicationReceiver({ source_id, source_sha256, receiving_entity }) {
  if (source_id === "s1-0a7ea8179c363c48" &&
      source_sha256 === "0a7ea8179c363c48d4699530cd320badc41c553d11236ead4e9665cfb13721a4" &&
      (receiving_entity === "Cameron Park Community Services District (Fire Protection)" ||
       receiving_entity === "Cameron Park Community Services District (Parks & Recreation)"))
    return "Cameron Park Community Services District";
  if (source_id === "city-of-foster-city-2024-25-c235326b" &&
      source_sha256 === "c235326b9ad1207276fe09c19be95ba17944a4974333e2529b3abf329bc56f98" &&
      receiving_entity === "Foster City city")
    return "City of Foster City";
  return receiving_entity;
}

// A city can have separate release names in the collections and fund tables.
// Link a program statement only through that year's municipal record and the
// verified account directory for the same filing. Joint filings need a split.
export function accountStatementMatches(row, source, entity, municipality) {
  const receiver = row.receiving_entity;
  const cell = municipality?.years?.[row.fiscal_year];
  const accounts = source?._accounts;
  if (!entity || !entity.county || !["city", "town", "county"].includes(entity.type) ||
      receiver !== municipality?.agency || !receiver || !cell ||
      !cell[0]?.includes(entity.name) || !(cell[1]?.includes(receiver) || cell[2]?.includes(receiver)) ||
      !Array.isArray(accounts) || accounts.length !== 1) return false;
  const [account] = accounts;
  return source.source_id === row.source_id && source.source_sha256 === row.source_sha256 &&
    source.receiving_entity === receiver && account.name === receiver &&
    account.type === entity.type && account.county === entity.county;
}

// The document drawer lists evidence occurrences, not canonical figure groups.
export function sourceFigureOccurrences(figures, source, requestedPage) {
  const validPage = (n) => Number.isInteger(n) && n > 0 && (!source._pages || n <= source._pages);
  const occurrences = [];
  for (const figure of figures) {
    for (const row of figure.rows) {
      if (row.source_id !== source.source_id) continue;
      if (source._docKey && source._docKey !== source.source_id && publicationReceiver(row) !== source.receiving_entity) continue;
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

// Some archived reports contain selected pages only. Require the exact
// publication, issuer URL, receivers and release inputs before attaching a
// page list. Null entries have no supported page on the publisher's copy.
export function attachPublisherPages(model, index, files) {
  const unavailable = () => {
    for (const doc of model.sourceById.values()) doc._publisherPages = null;
    return false;
  };
  const hex = s => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
  if (index?.version !== 1 || !index.documents || typeof index.documents !== "object" ||
      Array.isArray(index.documents) || !Object.keys(index.documents).length || typeof files?.get !== "function") return unavailable();
  for (const path of ["sources/index.csv", "data/reported-fee-collections.csv",
    "data/fee-account-figures.csv", "data/collection-scope.json"]) {
    const hash = index.inputs?.[path];
    if (!hex(hash) || hash !== files.get(path)?.sha256) return unavailable();
  }
  const publications = new Map();
  for (const s of model.sources) {
    if (!publications.has(s.source_id)) publications.set(s.source_id, []);
    publications.get(s.source_id).push(s);
  }
  const links = [];
  for (const [id, item] of Object.entries(index.documents)) {
    const docs = publications.get(id);
    const whole = model.sourceById.get(id);
    if (!docs || !whole || !hex(item?.source_sha256) || !hex(item.original_sha256) ||
        item.original_sha256 === item.source_sha256 || !item.source_pdf ||
        !/^https?:\/\/[^#]+$/i.test(item.official_source_url) ||
        !Array.isArray(item.receivers) || item.receivers.length !== docs.length ||
        !Array.isArray(item.pages) || !item.pages.length) return unavailable();
    const names = new Set(item.receivers);
    if (names.size !== docs.length || new Set(docs.map(d => d.receiving_entity)).size !== docs.length ||
        docs.some(d => !d.receiving_entity || !names.has(d.receiving_entity))) return unavailable();
    let previous = 0;
    for (const page of item.pages) {
      if (page === null) continue;
      if (!Number.isSafeInteger(page) || page <= previous) return unavailable();
      previous = page;
    }
    if (!previous) return unavailable();
    const pages = Object.freeze([...item.pages]);
    for (const doc of new Set([...docs, whole])) {
      if (doc.source_id !== id || doc.source_sha256 !== item.source_sha256 ||
          doc.source_pdf !== item.source_pdf || doc.official_source_url !== item.official_source_url ||
          doc._pages !== pages.length) return unavailable();
      links.push([doc, { id, pages, names, recipient: doc.receiving_entity,
        sha: item.source_sha256, pdf: item.source_pdf, url: item.official_source_url }]);
    }
  }
  for (const doc of model.sourceById.values()) delete doc._publisherPages;
  for (const [doc, mapping] of links) doc._publisherPages = mapping;
  return true;
}

// Row-specific publisher links keep the original website/document but never
// retain an unverified PDF page fragment. A verified original page replaces
// any prior PDF page fragment; non-page anchors remain intact when uncertain.
function publisherUrl(raw) {
  try {
    const value = String(raw || "").trim();
    if (!/^https?:\/\//i.test(value)) return null;
    const url = new URL(value);
    return url.username || url.password ? null : url;
  } catch { return null; }
}
function isPageFragment(url) {
  return /(?:^|[&;])page=/i.test(url.hash.slice(1));
}
export function publisherRowUrl(raw, verifiedPage) {
  const url = publisherUrl(raw);
  if (!url) return null;
  if (Number.isSafeInteger(verifiedPage) && verifiedPage > 0) url.hash = "page=" + verifiedPage;
  else if (isPageFragment(url)) url.hash = "";
  return url.href;
}

// An archive has its own verified PDF bytes. A different row URL may still
// be useful to the reader, but neither the archive page nor an equal title
// establishes that URL's page numbering. Collection/fund receiver identities
// are checked; a schedule row's attributed charging agency need not be the
// publisher of the PDF in which the rate is printed.
function rowBoundToPublisher(source, row, n) {
  if (!source || !row.source_id || row.source_id !== source.source_id ||
      !/^[a-f0-9]{64}$/.test(row.source_sha256 || "") || row.source_sha256 !== source.source_sha256 ||
      row.official_source_url !== source.official_source_url ||
      (row.source_pdf && row.source_pdf !== source.source_pdf) ||
      (row.physical_pdf_page && Number(row.physical_pdf_page) !== n)) return false;
  const url = publisherUrl(source.official_source_url);
  if (!url || (url.hash && !isPageFragment(url))) return false;
  const receiver = publicationReceiver(row);
  if (receiver && (source._whole ? !String(source.receiving_entity || "").split("; ").includes(receiver)
      : receiver !== source.receiving_entity)) {
    // In a single-document registry entry, differing receiver labels can
    // describe beneficiaries or old municipality spellings in that same PDF.
    // Require the actual unscoped document key and exact archive PDF identity
    // in addition to the already verified ID, SHA and URL. Scoped or ambiguous
    // publisher entries still require their exact recipient binding.
    if (source._whole || source._docKey !== source.source_id || !row.source_pdf ||
        row.source_pdf !== source.source_pdf) return false;
  }
  const count = Number(source._pages || source.physical_page_count);
  return Number.isSafeInteger(count) && count >= n;
}

// A release PDF can be an extract. Only the publisher link uses the
// original packet page. Require the entire page map to match the extract.
export function publisherPage(source, page, row = null) {
  const n = Number(page);
  if (!Number.isSafeInteger(n) || n < 1) return null;
  const title = String(source?.publication_title || "");
  // The page belongs to our local printout. HTML, spreadsheets and word
  // processing files do not share its PDF page numbers. Match only format
  // labels in the index and the path extension, never a query parameter.
  const path = String(source?.official_source_url || "").split(/[?#]/, 1)[0];
  if (/\.(?:html?|csv|xlsx?|docx?|rtf|pptx?)$/i.test(path) ||
      title.endsWith(" / print copy of the county web report") ||
      /\bMFA (?:print extract|text print of official web page|extract of official webpage|transcription of selected Excel cells)\b/i.test(title) ||
      /\bHTML SHA-256\b|\b(?:DOCX?|XLSX?|CSV|workbook|DocumentCenter\d+) rendering\b/i.test(title)) return null;
  if (row && ((row.source_id && !source) || (row.physical_pdf_page && Number(row.physical_pdf_page) !== n))) return null;
  if (source?._publisherPages !== undefined) {
    const binding = source._publisherPages;
    if (!binding || binding.id !== source.source_id || source.source_sha256 !== binding.sha ||
        source.source_pdf !== binding.pdf || source.official_source_url !== binding.url ||
        source.receiving_entity !== binding.recipient || source._pages !== binding.pages.length) return null;
    if (row) {
      const receiver = publicationReceiver(row) || row.agency;
      const url = publisherUrl(binding.url);
      if (!url || (url.hash && !isPageFragment(url)) || row.source_id !== binding.id || row.source_sha256 !== binding.sha ||
          row.official_source_url !== binding.url || (row.source_pdf && row.source_pdf !== binding.pdf) ||
          !binding.names.has(receiver) || (!source._whole && receiver !== binding.recipient)) return null;
    }
    return binding.pages[n - 1] ?? null;
  }
  if (row && !rowBoundToPublisher(source, row, n)) return null;
  // The older titles use "pages" and some Fresno titles append the fiscal
  // year after the packet page. Keep the same complete page-map checks.
  const suffix = / \/ (?:packet )?pages? (.+?)(?: \/ FY \d{4}[-–]\d{2})?$/.exec(title);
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
        const receiver = publicationReceiver({ source_id: id, source_sha256: doc.sha256, receiving_entity: entry.name });
        const scoped = model.sourceById.get(id + "~" + receiver);
        if (!scoped || scoped.source_sha256 !== doc.sha256 || scoped.receiving_entity !== receiver) return false;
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

// An old link may name a total now listed as supporting evidence. Keep
// the row out of the figure model, including all rollups and exports.
export function supportingEvidence(model, entries, id) {
  if (!id || model.figureById.has(id) || !entries) return null;
  const matches = [];
  for (const [agency, entry] of Object.entries(entries)) {
    if (!Array.isArray(entry?.rows)) continue;
    for (const row of entry.rows) {
      if (row.record_id === id || row.figure_group_id === id) matches.push({agency, entry, row});
    }
  }
  if (matches.length !== 1) return null;
  const {agency, entry, row} = matches[0];
  const page = Number(row.physical_pdf_page);
  if (row.included_in_totals !== false || !entry.detail || !row.record_id ||
      !row.source_id || !/^[a-f0-9]{64}$/.test(row.source_sha256) ||
      !/^[a-f0-9]{64}$/.test(row.outlined_figure_sha256) ||
      !Number.isSafeInteger(page) || page < 1 || !row.outlined_figure_pdf || !row.source_pdf ||
      String(row.value_usd ?? "").trim() === "" || !Number.isFinite(Number(row.value_usd))) return null;
  const whole = model.sourceById.get(row.source_id);
  const doc = whole?._whole ? model.sourceById.get(row.source_id + "~" + publicationReceiver(row)) : whole;
  if (!doc || doc.source_id !== row.source_id || doc.source_sha256 !== row.source_sha256 ||
      doc.source_pdf !== row.source_pdf || doc.official_source_url !== row.official_source_url ||
      !Number.isSafeInteger(doc._pages) || page > doc._pages) return null;
  // Tracy is the reporting city on these two collections for other agencies.
  // The recipient field may be blank or name the other agency.
  const tracy = agency === "City of Tracy" && doc.receiving_entity === "Tracy city" &&
    row.source_jurisdiction === agency && row.county === "San Joaquin" && row.entity_type === "city" &&
    ((row.source_id === "source-de77eeea2d362099" &&
      row.source_sha256 === "de77eeea2d3620997e3a50a4f7acd24c90cf092b46a02ca250feb434634e1d40") ||
     (row.source_id === "source-0899691bec249611" &&
      row.source_sha256 === "0899691bec249611d38e230655055ae4bcb392874948c49661314777c5eacf46"));
  // The original Fairfield audit is catalogued under the roster name.
  // Only this superseded accrual total uses that label in a cash comparison.
  const fairfield = agency === "City of Fairfield" && doc.receiving_entity === "Fairfield city" &&
    row.receiving_entity === agency && row.source_jurisdiction === agency &&
    row.county === "Solano" && row.entity_type === "city" && row.scope === "separate_revenue" &&
    row.source_id === "fairfield-city-05c7bb8f0daa" &&
    row.source_sha256 === "05c7bb8f0daadb9074a6698a683c88747f269a8d042d3e48a253b21e49dad5e2" &&
    row.record_id === "fairfield-city-2004-05-city-projects-development-fees-05c7bb8f0daa" &&
    row.figure_group_id === row.record_id && row.fiscal_year === "2004-05" && page === 121 &&
    row.fee_program === "City Projects Development Fees" && row.value_usd === "10829438";
  if (!tracy && !fairfield && doc.receiving_entity !== agency && doc.receiving_entity !== publicationReceiver(row) &&
      model.entityByName.get(doc.receiving_entity)?.name !== agency) return null;
  return {agency, row, page, detail:entry.detail, doc};
}
