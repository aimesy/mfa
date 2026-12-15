// node tests/payments.test.mjs
import assert from "node:assert/strict";
import { parsePermits, orderRows, permitDateLabel } from "../lib/payments.js";

const head = "agency,fiscal_year,development_type,measure,permits,median_usd,p25_usd,p75_usd,min_usd,max_usd,types_as_printed,fees_counted,source_sha256";
const by = parsePermits([head,
  "City of A,2024-25,Nonresidential,paid,2,9000.00,8000.00,10000.00,7000.00,11000.00,COMMERCIAL,Impact fees,aa",
  "City of A,2024-25,Single family,paid,10,30000.00,29000.00,31000.00,1000.00,40000.00,SFR,Impact fees,aa",
  "City of A,,Single family,paid,1,500.00,500.00,500.00,500.00,500.00,SFR,Impact fees,aa",
  "City of A,2023-24,Single family,paid,4,28000.00,27000.00,29000.00,26000.00,30000.00,SFR,Impact fees,aa",
].join("\n") + "\n");
const rows = orderRows(by.get("City of A"));
assert.deepEqual(rows.map((r) => [r.type, r.fy]), [
  ["Single family", "2023-24"], ["Single family", "2024-25"], ["Single family", ""], ["Nonresidential", "2024-25"]]);
assert.equal(rows[1].median, 30000);
assert.throws(() => parsePermits("agency\nX\n"), /missing columns/);
const dated = (measure, basis, year = "2024-25") => parsePermits(
  head + ",date_basis,date_field\n" +
  `City of A,${year},Single family,${measure},2,90,80,100,70,110,SFR,Park fees,aa,${basis},Source date\n`
).get("City of A")[0];
assert.equal(permitDateLabel(dated("paid amount by issue date", "issue_date")), "Permit issue");
assert.equal(permitDateLabel(dated("charged", "application_date")), "Application");
assert.equal(permitDateLabel(dated("paid", "payment_date")), "Payment");
assert.equal(permitDateLabel(dated("charged", "undated", "")), "Undated");
assert.equal(permitDateLabel(dated("transaction activity", "transaction_date")), "Transaction");
assert.equal(permitDateLabel(rows[0]), "Unspecified");
for (const basis of ["charge_date", "record_date", "issue_date", "application_date", "transaction_date", "undated"])
  assert.throws(() => dated("paid", basis), /Inconsistent permit date/);
assert.throws(() => dated("charged", "undated"), /Inconsistent permit date/);
assert.throws(() => dated("paid", "payment_date", ""), /Inconsistent permit date/);
console.log("permits ok");
