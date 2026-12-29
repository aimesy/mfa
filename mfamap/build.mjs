// Build the asset-only MFAMap Worker with Node 22. The module has no runtime bindings.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync, writeFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {resolve} from "node:path";
import {SOURCES,validateFallbrookSnapshot} from "./fallbrook-history.mjs";
import {SOURCE,validateDistrictSnapshot} from "./district-overlay.mjs";

const digest = text => createHash("sha256").update(text).digest("hex");
const read = name => readFileSync(new URL(name, import.meta.url), "utf8");
const type = {
  "/": "text/html",
  "/app.js": "text/javascript",
  "/style.css": "text/css",
  "/oakland-fee-zones.geojson": "application/geo+json",
  "/district-overlay.mjs": "text/javascript",
  "/rainbow-district.geojson": "application/geo+json",
  "/rainbow-place-intersections.json": "application/json",
  "/fallbrook-history.mjs":"text/javascript",
  "/fallbrook-2019-district.geojson":"application/geo+json",
  "/fallbrook-2019-sewer.geojson":"application/geo+json",
  "/health": "application/json",
};
export const zoneDigest = "4742fe4e272accfede1bafeae299ca6f40a318c3b738c6e566c7ac4d9fb44034";

export function build() {
  const zoneFile = "/oakland-fee-zones.geojson";
  const zones = read(zoneFile.slice(1));
  assert.equal(digest(zones), zoneDigest, "Review changes to Oakland's zone layer before publishing");
  const shape = JSON.parse(zones);
  assert.equal(shape.type, "FeatureCollection");
  assert.deepEqual(shape.features.map(f => f.properties.NAME).sort(), ["Fee Zone 1","Fee Zone 2","Fee Zone 3"]);
  const districtFiles = Object.fromEntries(["district-overlay.mjs","rainbow-district.geojson","rainbow-place-intersections.json"].map(name=>["/"+name,read(name)]));
  assert.equal(digest(districtFiles["/rainbow-district.geojson"]),"021e687fa5cadcf37a4efc8ed8ebc3086464b5810b3fa4ea8b06c3557d6077fb");
  assert.equal(digest(districtFiles["/rainbow-place-intersections.json"]),"05cdc3bd2aed61349ef5b0dd7b65307b169d9184105ec5d151a8147b4825ff7a");
  assert.equal(digest(districtFiles["/rainbow-district.geojson"]),SOURCE.sha256);
  assert.equal(digest(districtFiles["/rainbow-place-intersections.json"]),SOURCE.overlapSHA256);
  validateDistrictSnapshot(JSON.parse(districtFiles["/rainbow-district.geojson"]), JSON.parse(districtFiles["/rainbow-place-intersections.json"]));
  districtFiles["/fallbrook-history.mjs"]=read("fallbrook-history.mjs");
  for(const [i,s] of SOURCES.entries()) { const url="/"+s.id+".geojson"; districtFiles[url]=read(url.slice(1)); assert.equal(digest(districtFiles[url]),s.sha); validateFallbrookSnapshot(JSON.parse(districtFiles[url]),i); }
  const js = read("app.js");
  const css = read("style.css");
  let html = read("index.html");
  for (const name of ["theme.css","theme-bar.css","bug-report.css","theme.js","bug-report.js"]) {
    assert.equal(html.split('https://aimesy.github.io/themes/src/' + name + '"').length, 2, name);
  }
  assert.match(html, /<output\s+[^>]*id="zone"/);
  assert.doesNotMatch(html, /<select\s+[^>]*id="zone"|select zone|confirm manually|challenge-platform|cf_chl/i);
  assert.match(js, /oakland-fee-zones\.geojson/);
  assert.ok(js.includes(zoneDigest));
  const hash = digest([html, css, js, zones, ...Object.values(districtFiles), fetchAsset.toString()].map(digest).join("\n")).slice(0,16);
  for (const asset of ["/style.css","/app.js"]) {
    assert.equal(html.split('"' + asset + '"').length, 2);
    html = html.replace('"' + asset + '"','"' + asset + '?v=' + hash + '"');
  }
  const health = {status:"ok", release:"oakland-public-preview-" + hash, assessments:"not-published",
    map:"public-source-live-preview", zones:"City of Oakland, Impact Fee Zones", zone_sha256:zoneDigest, district_boundary:"reviewed-tax-fund-jurisdiction-only", district_sha256:digest(districtFiles["/rainbow-district.geojson"])};
  const contents = {
    "/": html, "/style.css":css, "/app.js":js, [zoneFile]:zones, ...districtFiles, "/health": JSON.stringify(health),
  };
  const result = Object.entries(contents).map(([url, body]) =>
    [url, {body, type:type[url] + "; charset=utf-8", tag:'"' + digest(body) + '"'}]);
  const source = "const assets = new Map(" + JSON.stringify(result) + ");\n" +
    fetchAsset.toString() + "\nexport default { fetch: fetchAsset };\n";
  return { source, health };
}

// Only these public routes exist. No general file server, private records, proxy or query logging.
function fetchAsset(request) {
  const headers = {
    "X-Content-Type-Options":"nosniff",
    "Referrer-Policy":"no-referrer",
    "X-Frame-Options":"DENY",
    "X-Robots-Tag":"noindex",
    "Cache-Control":"no-store",
  };
  const head = request.method === "HEAD";
  if (request.method !== "GET" && !head) {
    return new Response("Method not allowed", {status:405,headers:{...headers, Allow:"GET, HEAD"}});
  }
  const path = new URL(request.url).pathname;
  const file = assets.get(path);
  if (!file) return new Response(head ? null : "Not found", {status:404,headers});
  headers["Content-Type"] = file.type;
  headers["ETag"] = file.tag;
  if (path !== "/health") headers["Cache-Control"] = "public, max-age=0, must-revalidate";
  if (request.headers.get("If-None-Match") === file.tag) {
    return new Response(null, {status:304,headers});
  }
  return new Response(head ? null : file.body, {headers});
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  assert.equal(process.argv.length, 3, "node build.mjs <output-worker.mjs>");
  const {source,health} = build();
  writeFileSync(process.argv[2], source, {flag:"wx"});
  console.log(health.release, digest(source));
}
