import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseCsvObjects } from "../lib/csv.js";
import { buildModel } from "../lib/model.js";
import { attachPublisherPages, publisherPage, publisherRowUrl, manifestFiles, manifestDirectoryEntry, fetchManifestBoundText } from "../lib/source-figures.js";

// A successful status and parseable shape do not establish a complete input.
// Use exact raw response bytes, including UTF-8 BOM and CRLF, not re-encoding.
{
  const fixtures=[
    ["data/fee-schedules.csv","\ufeffschedule_row_id,rate\r\na,2\r\n","schedule_row_id,rate\r\n"],
    ["data/fee-schedule-examples.csv","agency,example\r\nA,detached_house\r\n","agency,example\r\n"],
    ["data/regional-schedules.json",'["region"]','[]'],
  ];
  for (const [path,text,truncated] of fixtures) {
    const bytes=new TextEncoder().encode(text),entry={path,bytes:bytes.byteLength,sha256:createHash("sha256").update(bytes).digest("hex")};
    const raw={files:[entry],file_count:1,total_bytes:entry.bytes},manifest={...raw,files:manifestFiles(raw)};
    let calls=0;const respond=body=>async p=>{assert.equal(p,path);calls++;return new Response(body);};
    assert.equal(await fetchManifestBoundText(manifest,path,respond(bytes)),new TextDecoder().decode(bytes));
    assert.equal(calls,1);
    await assert.rejects(fetchManifestBoundText(manifest,path,respond(truncated)),/byte count mismatch/);
    const tampered=bytes.slice();tampered[tampered.length-2]^=1;
    await assert.rejects(fetchManifestBoundText(manifest,path,respond(tampered)),/SHA-256 mismatch/);
    assert.equal(calls,3);
    // Legacy uncounted manifests still protect any listed file.
    const early={files:manifest.files};
    await assert.rejects(fetchManifestBoundText(early,path,respond(truncated)),/byte count mismatch/);
    let missingCalls=0;const missing=async()=>{missingCalls++;return new Response("historical");};
    await assert.rejects(fetchManifestBoundText(manifest,"data/not-yet-published.csv",missing),/HTTP 404/);
    assert.equal(missingCalls,0);
    assert.equal(await fetchManifestBoundText(early,"data/legacy.csv",missing),"historical");
    assert.equal(missingCalls,1);
  }
}

{
  const entry={path:"data/known.json",sha256:"a".repeat(64),bytes:42};
  const raw={files:[entry],file_count:1,total_bytes:42};
  assert.equal(manifestFiles(raw).get(entry.path),entry);
  for (const invalid of [null,{}, {files:[]},{files:[entry,entry]}, {files:[entry],file_count:2},
      {files:[entry],file_count:null},{files:[entry],total_bytes:null},{files:[entry],total_bytes:41},
      {files:[{...entry,sha256:"bad"}]},{files:[{...entry,bytes:-1}]}])
    assert.throws(()=>manifestFiles(invalid), /Malformed release manifest/);
  const manifest={...raw,files:manifestFiles(raw)};
  assert.equal(manifestDirectoryEntry(manifest,entry.path,{requireCompleteIndex:true}),entry);
  assert.equal(manifestDirectoryEntry(manifest,"missing",{requireCompleteIndex:true}),null);
  const early={files:manifestFiles({files:[entry]})};
  assert.equal(manifestDirectoryEntry(early,entry.path,{requireCompleteIndex:true}),entry);
  assert.equal(manifestDirectoryEntry(early,"missing"),null);
  assert.throws(()=>manifestDirectoryEntry(early,"missing",{requireCompleteIndex:true}), /cannot verify omission/);
}

// Legacy fallback page offsets are allowed only for a row that belongs to the
// exact registered PDF and publisher URL. No-row document views remain intact.
{
  const source={source_id:"report",source_sha256:"a".repeat(64),receiving_entity:"Agency A",source_pdf:"archived.pdf",
    official_source_url:"https://example.gov/fee-2027.pdf",_pages:5,publication_title:"Council packet / packet pages 31–35"};
  const row={...source,physical_pdf_page:"3"};
  assert.equal(publisherPage(source,3,row),33);
  assert.equal(publisherRowUrl(row.official_source_url,33),row.official_source_url+"#page=33");
  // Schedule issuer attribution is different from a collection receiver.
  assert.equal(publisherPage(source,3,{...row,receiving_entity:"",agency:"Water District"}),33);
  const whole={...source,_whole:true,receiving_entity:"Agency A; Agency B"};
  assert.equal(publisherPage(whole,3,{...row,receiving_entity:"Agency B"}),33);
  for (const patch of [{source_id:"legacy-other"},{source_sha256:"b".repeat(64)},{source_pdf:"other.pdf"},
    {physical_pdf_page:"2"},{receiving_entity:"Agency B"},{official_source_url:"https://example.gov/fee-2025.pdf"},
    {official_source_url:""},{source_id:""}]) assert.equal(publisherPage(source,3,{...row,...patch}),null);
  assert.equal(publisherPage({...source,official_source_url:""},3,{...row,official_source_url:""}),null);
  assert.equal(publisherPage(null,3,row),null);
  assert.equal(publisherPage(source,6,{...row,physical_pdf_page:"6"}),null);
  const singleDoc={...source,_docKey:source.source_id};
  assert.equal(publisherPage(singleDoc,3,{...row,receiving_entity:"Legacy Agency A label"}),33);
  assert.equal(publisherPage(singleDoc,3,{...row,receiving_entity:"Legacy Agency A label",source_pdf:""}),null);
  assert.equal(publisherPage({...source,_docKey:source.source_id+"~Agency A"},3,{...row,receiving_entity:"Agency B"}),null);
  assert.equal(publisherPage(source,3),33);
  assert.equal(publisherPage({...source,publication_title:"Full report"},3,row),3);
  assert.equal(publisherRowUrl("https://example.gov/older.pdf#page=77",null),"https://example.gov/older.pdf");
  assert.equal(publisherRowUrl("https://example.gov/older.pdf#view=Fit&page=77",null),"https://example.gov/older.pdf");
  assert.equal(publisherRowUrl("https://example.gov/web#section",null),"https://example.gov/web#section");
  assert.equal(publisherRowUrl("https://example.gov/fee-2027.pdf#page=1",33),"https://example.gov/fee-2027.pdf#page=33");
  assert.equal(publisherRowUrl("https://example.gov/fee-2027.pdf?name=fee%20a#page=1",null),"https://example.gov/fee-2027.pdf?name=fee%20a");
  for (const url of ["javascript:alert(1)","https://user:password@example.gov/a.pdf",""]) assert.equal(publisherRowUrl(url,null),null);
}

const paths = ["sources/index.csv", "data/reported-fee-collections.csv",
  "data/fee-account-figures.csv", "data/collection-scope.json"];
const inputs = Object.fromEntries(paths.map((path, i) => [path, String(i).repeat(64)]));
const files = new Map(paths.map(path => [path, { sha256: inputs[path] }]));
const id = "shared", receivers = ["Agency One", "Agency Two"];
const report = {
  source_sha256: "a".repeat(64), source_pdf: "release/short.pdf",
  official_source_url: "https://example.gov/report.pdf?item=123",
};
const publications = receivers.map(receiving_entity => ({
  ...report, receiving_entity, source_id: id, physical_page_count: "4",
}));
const unrelated = { ...publications[0], source_id: "other", publication_title: "Meeting / pages 1, 13, 24, 29" };
const model = buildModel([], [...publications, unrelated]);
const index = { version: 1, inputs, documents: {
  [id]: { ...report, receivers, original_sha256: "b".repeat(64), pages: [null, 43, 44, 68] },
} };
const whole = model.sourceById.get(id);
const [first, second, other] = model.sources;
assert.equal(attachPublisherPages(model, index, files), true);
for (const s of [first, second, whole]) {
  assert.deepEqual([0, 1, 2, 3, 4, 5, "2.5"].map(page => publisherPage(s, page)),
    [null, null, 43, 44, 68, null, null]);
}
assert.equal(publisherPage(other, 2), 13);
assert.equal(publisherPage(first, 2, publications[0]), 43);
assert.equal(publisherPage(first, 2, publications[1]), null);
assert.equal(publisherPage(whole, 2, publications[1]), 43);
assert.equal(publisherPage(null, 2, publications[1]), null);
for (const wrong of [
  { receiving_entity: "Agency Three" }, { source_id: "other" },
  { source_sha256: "f".repeat(64) }, { source_pdf: "release/other.pdf" },
  { official_source_url: report.official_source_url + "&rev=2" }, { physical_pdf_page: 3 },
]) {
  assert.equal(publisherPage(first, 2, { ...publications[0], ...wrong }), null);
  if (!wrong.physical_pdf_page) assert.equal(publisherPage({ ...first, ...wrong }, 2), null);
}

for (const edit of [
  i => { i.version = 2; },
  i => { i.documents = {}; },
  i => { i.documents.missing = i.documents[id]; },
  i => { i.documents[id].receivers = ["Agency One", "Agency One"]; },
  i => { i.documents[id].receivers = ["Agency One", "Agency Three"]; },
  i => { i.documents[id].source_sha256 = "0".repeat(64); },
  i => { i.documents[id].original_sha256 = report.source_sha256; },
  i => { i.documents[id].source_pdf = "other.pdf"; },
  i => { i.documents[id].official_source_url = "https://example.gov/report.pdf"; },
  ...paths.map(p => i => { i.inputs[p] = "f".repeat(64); }),
  ...[[1, 2], [null, null, null, null], [0, 2, 3, 4], [1, 2, 3, "4"],
    [1, 3, null, 2], [1, 3, 3, 4], [1, 2, 3, 4.5]].map(p => i => { i.documents[id].pages = p; }),
]) {
  const copy = structuredClone(index);
  edit(copy);
  assert.equal(attachPublisherPages(model, copy, files), false);
  for (const s of model.sourceById.values()) assert.equal(publisherPage(s, 2), null);
  assert.equal(attachPublisherPages(model, index, files), true);
  assert.equal(publisherPage(first, 2), 43);
  assert.equal(publisherPage(other, 2), 13);
}

const root = resolve(process.env.MFA_DATA_ROOT || fileURLToPath(new URL("../../mfa-data", import.meta.url)));
const directory = resolve(root, "sources/publisher-pages.json");
if (existsSync(directory)) {
  const data = JSON.parse(readFileSync(directory));
  const manifest = new Map(JSON.parse(readFileSync(resolve(root, "manifest.json"))).files.map(f => [f.path, f]));
  for (const p of [...paths, "sources/publisher-pages.json"]) {
    const bytes = readFileSync(resolve(root, p));
    assert.equal(manifest.get(p).bytes, bytes.length, p);
    assert.equal(manifest.get(p).sha256, createHash("sha256").update(bytes).digest("hex"), p);
  }
  const rows = parseCsvObjects(readFileSync(resolve(root, paths[0]), "utf8")).rows;
  const actual = buildModel([], rows);
  assert.equal(attachPublisherPages(actual, data, manifest), true);
  let verified = 0, missing = 0;
  for (const [sid, record] of Object.entries(data.documents)) {
    const group = actual.sourceById.get(sid);
    for (const name of record.receivers) {
      const doc = record.receivers.length === 1 ? group : actual.sourceById.get(sid + "~" + name);
      const row = { ...record, receiving_entity: name, source_id: sid };
      for (const [i, value] of record.pages.entries()) {
        assert.equal(publisherPage(doc, i + 1, row), value, sid);
        assert.equal(publisherPage(group, i + 1, row), value, sid);
        if (value === null) missing++;
        else verified++;
      }
    }
  }
  console.log(verified, "verified and", missing, "unassigned page references across recipient records");
}
console.log("Publisher pages, shared documents, changed copies and missing citations passed.");
