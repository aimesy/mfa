import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseStatsAssessedRows, summarizeAssessedRows, STATS_ASSESSMENT_SOURCES } from "../lib/fee-assessment-summary.js";

const [source] = STATS_ASSESSMENT_SOURCES;
const base = { agency:source.agency,source_sha256:source.sha,measure:"charged on permit",date_basis:source.date,
  land_use_source_field:source.field,fiscal_year:"2025-26",land_use_rollup:"Residential",fee_program_as_printed:"Road fee",
  land_use_group_key:"residential",land_use_subtag_key:"sf",land_use_label_as_printed:"NEWSFR",
  assessed_cents:1200,assessment_line_count:2,partial_fiscal_year:false };
const text = (...rows) => JSON.stringify({schema_version:1,rows});
test("assessment parser rejects paid / unknown states and duplicated source keys", () => {
  assert.throws(() => parseStatsAssessedRows(text({...base,measure:"paid"}),source),/Unverified/);
  assert.throws(() => parseStatsAssessedRows(text(base,base),source),/Duplicate/);
  assert.throws(() => parseStatsAssessedRows(text({...base,fiscal_year:"2025-28"}),source),/Unverified/);
  assert.throws(() => parseStatsAssessedRows(text({...base,source_sha256:"0"}),source),/Unverified/);
});
test("assessed means use true fee-line denominator, distinct from jurisdiction or printed rows", () => {
  const rows = parseStatsAssessedRows(text(base,{...base,fee_program_as_printed:"Water",assessment_line_count:1,assessed_cents:0}),source);
  const [s] = summarizeAssessedRows(rows);
  assert.deepEqual([s.n,s.sum,s.mean],[3,1200,400]);
  assert.equal(summarizeAssessedRows(rows,true).length,2);
  assert.throws(() => summarizeAssessedRows([...rows,rows[0]]),/Overlapping/);
});
for(const [i,s,n,cents] of [[0,"MFA_WATERFORD",406,151388655],[1,"MFA_VENTURA",1369,497621164]]) {
  test("exact verified " + s, {skip:!process.env[s]}, () => {
    const data = parseStatsAssessedRows(readFileSync(process.env[s],"utf8"),STATS_ASSESSMENT_SOURCES[i]);
    for(const p of [false,true]) {
      const summaries = summarizeAssessedRows(data,p);
      assert.deepEqual(summaries.reduce(([n,c],r)=>[n+r.n,c+r.sum],[0,0]),[n,cents]);
      assert.ok(summaries.every(r=>r.mean===r.sum/r.n));
    }
  });
}
