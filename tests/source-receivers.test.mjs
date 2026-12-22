import assert from "node:assert/strict";
import { buildModel, filterFigures } from "../lib/model.js";
import { publicationReceiver, sourceFigureOccurrences, sourceInventory, attachAccountSources } from "../lib/source-figures.js";

const csd = "Cameron Park Community Services District";
const fire = csd + " (Fire Protection)";
const parks = csd + " (Parks & Recreation)";
const other = "El Dorado County Fire Protection District";
const filing = {
  source_id: "s1-0a7ea8179c363c48", source_sha256: "0a7ea8179c363c48d4699530cd320badc41c553d11236ead4e9665cfb13721a4",
  source_pdf: "joint.pdf", physical_page_count: "26",
};
const records = [fire, parks, other].map((receiving_entity, i) => ({
  ...filing, receiving_entity, fiscal_year: "2023-24", physical_pdf_page: String(i * 2 + 2),
  record_id: "r" + i, figure_group_id: "g" + i, is_primary_in_figure_group: "true",
  fee_program: ["Fire", "Parks", "Fire"][i], value_usd: "7",
}));
const publications = [csd, other].map(receiving_entity => ({ ...filing, receiving_entity }));
const m = buildModel(records, publications);
assert.deepEqual(m.entities.map(e => [e.name, e.sum]), [[csd, 14], [other, 7]]);
assert.deepEqual(m.figures.map(f => f.primary.receiving_entity), [fire, parks, other]);
assert.deepEqual(m.figures.map(f => f.program), ["Fire", "Parks", "Fire"]);
const key = filing.source_id + "~" + csd;
assert.deepEqual(filterFigures(m.figures, { source: key }).map(f => f.page), [2, 4]);
assert.deepEqual(sourceFigureOccurrences(m.figures, m.sourceById.get(key)).occurrences.map(o => o.page), [2, 4]);
assert.equal(m.sourceById.get(filing.source_id)._figures, 3);
assert.deepEqual(sourceInventory(m.sources), { files: 1, pages: 26 });
for (const incorrect of [{ source_id: "other" }, { source_sha256: "different" }]) {
  assert.equal(publicationReceiver({ ...records[0], ...incorrect }), fire);
}
assert.equal(publicationReceiver({ ...filing, receiving_entity: csd + " (Other)" }), csd + " (Other)");

const id = "city-of-foster-city-2024-25-c235326b";
const sha = "c235326b9ad1207276fe09c19be95ba17944a4974333e2529b3abf329bc56f98";
const city = "City of Foster City";
const district = "Estero Municipal Improvement District";
const sourceRows = [city, district].map(receiving_entity => ({
  source_id: id, source_sha256: sha, source_pdf: "report.pdf", physical_page_count: "13", receiving_entity,
}));
const directory = { file_sha256: "accounts", documents: {
  [id]: { sha256: sha, receivers: [{ name: "Foster City city", pages: [6], records: 19, primary: 19 }] },
} };
const joint = buildModel([], sourceRows);
assert.equal(attachAccountSources(joint, directory, "accounts"), true);
assert.equal(joint.sourceById.get(id + "~" + city)._accounts[0].name, "Foster City city");
assert.equal(joint.sourceById.get(id + "~" + district)._accounts, undefined);
assert.equal(joint.sourceById.get(id)._fundRows, 19);
assert.equal(publicationReceiver({ source_id: id, source_sha256: "different", receiving_entity: "Foster City city" }), "Foster City city");
assert.equal(publicationReceiver({ source_id: "other", source_sha256: sha, receiving_entity: "Foster City city" }), "Foster City city");
console.log("Receiver aliases are scoped to the complete source ID, hash and printed name.");
