import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { documentDistrictAgency, indexDistricts } from "../lib/districts.js";

const districts = indexDistricts(JSON.parse(readFileSync(new URL("../legislative/districts.json", import.meta.url))));
const schedule = {
  source_id: "calimesa-116463060452",
  source_sha256: "1164630604522f61bc5e533fbc554a5fe75583bdb0b339c67ea1eca1a81d501b",
  receiving_entity: "Yucaipa Valley Water District",
};
assert.deepEqual(documentDistrictAgency(schedule)[1], { county: "Riverside", type: "special_district" });
const mapped = districts.lookup(...documentDistrictAgency(schedule));
assert.ok(mapped.county.includes("San Bernardino") && mapped.county.includes("Riverside"));
for (const change of [{ source_id: "different" }, { source_sha256: "changed" },
    { receiving_entity: "City of Calimesa" }, { _whole: true }]) {
  const [, role] = documentDistrictAgency({ ...schedule, ...change });
  assert.equal(role.county, "");
  assert.equal(role.type, undefined);
}
const historic = {
  source_id: "combined-filing-3476ee5f6f57",
  source_sha256: "3476ee5f6f570e26316a2954004648e09a40f46996c364ef8b6a4d7dc9041be9",
  receiving_entity: "CAMERON PARK COMMUNITY SERVICE DISTRICT",
};
assert.deepEqual(documentDistrictAgency(historic)[1], { county: "El Dorado", type: "special_district" });
const fire = {
  source_id: "s3-f2a5d1a3d131c79b",
  source_sha256: "f2a5d1a3d131c79b19a9eabd44c7c6535bf07bf666977e4240efde4b71a6dce8",
  receiving_entity: "North County Fire Protection District",
};
assert.equal(districts.lookup(fire.receiving_entity), null);
assert.equal(districts.lookup(...documentDistrictAgency(fire)).county, "San Diego");
assert.equal(districts.lookup(...documentDistrictAgency({ ...fire, source_sha256: "changed" })), null);
assert.equal(districts.lookup(...documentDistrictAgency({ ...fire, county: "Monterey" })).county, "Monterey");
console.log("Published recipient filters preserve exact document scope and multi-county boundaries.");
