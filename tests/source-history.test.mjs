import assert from "node:assert/strict";
import { buildModel, feeKey, filterFigures } from "../lib/model.js";
import { sourceFigureOccurrences } from "../lib/source-figures.js";

const cp = "Cameron Park Community Services District";
const original = "CAMERON PARK COMMUNITY SERVICE DISTRICT";
const exact = {
  source_id: "combined-filing-3476ee5f6f57",
  source_sha256: "3476ee5f6f570e26316a2954004648e09a40f46996c364ef8b6a4d7dc9041be9",
  receiving_entity: original, county: "El Dorado", source_pdf: "packet.pdf",
  fee_program: "Fire", physical_pdf_page: "2", value_usd: "5",
  is_primary_in_figure_group: "true", record_id: "one", figure_group_id: "one",
};
const first = { ...exact, receiving_entity: cp, source_id: "older",
  record_id: "old", figure_group_id: "old", fee_program: "Parks" };
const model = buildModel([first, exact], [exact, { ...exact, receiving_entity: "Other" }]);
assert.equal(model.entities.length, 1);
assert.equal(model.entities[0].name, cp);
assert.equal(model.entities[0].sum, 10);
assert.equal(model.entityByName.get(original), model.entityByName.get(cp));
assert.equal(model.feeByKey.get(feeKey(original, "Fire")), model.feeByKey.get(feeKey(cp, "Fire")));
assert.equal(model.figures[1].primary.receiving_entity, original);
assert.equal(filterFigures(model.figures, { entity: original }).length, 1);
const doc = model.sourceById.get(exact.source_id + "~" + original);
assert.equal(sourceFigureOccurrences(model.figures, doc).occurrences.length, 1);
for (const fail of [{ source_id: "different" }, { source_sha256: "changed" }, { county: "Elsewhere" }]) {
  assert.equal(buildModel([{ ...exact, ...fail }]).figures[0].entity, original);
}
const north = {
  ...exact, receiving_entity: "North County Fire Protection District", county: "San Diego",
  source_id: "s3-f2a5d1a3d131c79b",
  source_sha256: "f2a5d1a3d131c79b19a9eabd44c7c6535bf07bf666977e4240efde4b71a6dce8",
};
const one = buildModel([north]);
assert.equal(one.figures[0].entity, north.receiving_entity + " (San Diego)");
assert.equal(one.entityByName.has(north.receiving_entity), false);
assert.equal(filterFigures(one.figures, { entity: north.receiving_entity }).length, 0);
assert.equal(buildModel([{ ...north, county: "Monterey" }]).figures[0].entity, north.receiving_entity);
console.log("Filing-specific historical district names preserve raw rows, direct links and county scope.");
