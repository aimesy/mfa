import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseCsvObjects } from "../lib/csv.js";
import { buildModel, filterFigures } from "../lib/model.js";
import { sourceFigureOccurrences, sourceInventory, attachAccountSources } from "../lib/source-figures.js";

const id = "joint-filing";
const names = ["Agency #1", "Agency & District"];
const publications = names.map(receiving_entity => ({
  source_id: id, source_pdf: "filing.pdf", source_sha256: "abc", receiving_entity,
  physical_page_count: "16", publication_title: receiving_entity + " report",
}));
const amounts = names.map((receiving_entity, i) => ({
  ...publications[i], record_id: "a" + i, figure_group_id: "g" + i,
  receiving_entity, value_usd: "7", is_primary_in_figure_group: "true",
  fiscal_year: "2024-25", fee_program: "Parks", physical_pdf_page: String(i + 5),
}));
const model = buildModel(amounts, publications);
const directory = { file_sha256: "verified", documents: { [id]: {
  sha256: "abc", receivers: names.map((name, i) => ({
    name, type: "district", county: "Test", records: i + 2, primary: i + 1, pages: [i + 1],
  })),
} } };
const full = model.sourceById.get(id);
assert.equal(full._whole, true);
assert.equal(full._figures, 2);
assert.deepEqual(sourceFigureOccurrences(model.figures, full).occurrences.map(o => o.page), [5, 6]);
assert.equal(filterFigures(model.figures, { source: id }).length, 2);
assert.deepEqual(sourceInventory(model.sources), { files: 1, pages: 16 });
assert.deepEqual(sourceInventory(model.sources.slice(0, 1)), { files: 1, pages: 16 });
assert.equal(attachAccountSources(model, directory, "different"), false);
for (const edit of [
  doc => { doc.sha256 = "different"; }, doc => { doc.receivers[1].pages = [17]; },
  doc => { doc.receivers[1].name = "unknown"; }, doc => { doc.receivers[0].primary = 4; },
]) {
  const copy = structuredClone(directory);
  edit(copy.documents[id]);
  assert.equal(attachAccountSources(model, copy, "verified"), false);
  assert.equal(model.sources[0]._accounts, undefined);
}
assert.equal(attachAccountSources(model, directory, "verified"), true);
assert.equal(full._fundRows, 5);
assert.deepEqual([...model.fundAgencies], names);
for (const [i, pub] of model.sources.entries()) {
  assert.equal(model.sourceById.get(pub._docKey), pub);
  assert.deepEqual([...model.entityByName.get(names[i]).sources], [pub._docKey]);
  assert.equal(pub._figures, 1);
  assert.equal(pub._fundRows, i + 2);
  assert.deepEqual(pub._accounts.map(e => e.name), [names[i]]);
  assert.deepEqual(filterFigures(model.figures, { source: pub._docKey }).map(f => f.entity), [names[i]]);
  assert.deepEqual(sourceFigureOccurrences(model.figures, pub).occurrences.map(o => o.page), [i + 5]);
  assert.equal(sourceFigureOccurrences([], pub).page, i + 1);
  assert.equal(sourceFigureOccurrences([], pub, 11).page, 11);
}

// A publication with multiple receiving agencies in one index entry keeps every
// account link but cannot supply a county from any single recipient.
const combined = buildModel([], [{ ...publications[0], receiving_entity: names.join("; ") }]);
assert.equal(attachAccountSources(combined, directory, "verified"), true);
assert.equal(combined.sources[0]._fundRows, 5);
assert.equal(combined.sources[0].county, undefined);

const root = resolve(process.env.MFA_DATA_ROOT || fileURLToPath(new URL("../../mfa-data", import.meta.url)));
const file = resolve(root, "sources/fund-references.json");
if (existsSync(file)) {
  const read = path => readFileSync(resolve(root, path));
  const csv = read("data/fee-account-figures.csv");
  const data = JSON.parse(readFileSync(file));
  const actual = buildModel([], parseCsvObjects(read("sources/index.csv").toString()).rows);
  assert.equal(attachAccountSources(actual, data, createHash("sha256").update(csv).digest("hex")), true);
  const check = new Map();
  for (const s of actual.sources) {
    for (const a of s._accounts || []) {
      const k = JSON.stringify([s.source_id, a.name]);
      assert(!check.has(k));
      check.set(k, { records: a.records, primary: a.primary, pages: new Set(a.pages), hash: s.source_sha256 });
    }
  }
  const rows = parseCsvObjects(csv.toString()).rows;
  for (const r of rows) {
    const ref = check.get(JSON.stringify([r.source_id, r.receiving_entity]));
    assert.equal(ref.hash, r.source_sha256);
    ref.records--;
    if (r.is_primary_in_figure_group === "true") ref.primary--;
    ref.pages.delete(Number(r.physical_pdf_page));
  }
  for (const ref of check.values()) assert.deepEqual([ref.records, ref.primary, ref.pages.size], [0, 0, 0]);
  console.log(rows.length, "fund rows linked to", check.size, "source and recipient pairs");
}
console.log("Shared filings, report links, page counts and account directory passed.");
