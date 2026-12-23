// Build the asset-only MFAMap Worker with Node 22. The module has no runtime bindings.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync, writeFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {resolve} from "node:path";

const digest = text => createHash("sha256").update(text).digest("hex");
const read = name => readFileSync(new URL(name, import.meta.url), "utf8");
const type = {
  "/": "text/html",
  "/app.js": "text/javascript",
  "/style.css": "text/css",
  "/oakland-fee-zones.geojson": "application/geo+json",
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
  const hash = digest([html, css, js, zones, fetchAsset.toString()].map(digest).join("\n")).slice(0,16);
  for (const asset of ["/style.css","/app.js"]) {
    assert.equal(html.split('"' + asset + '"').length, 2);
    html = html.replace('"' + asset + '"','"' + asset + '?v=' + hash + '"');
  }
  const health = {status:"ok", release:"oakland-public-preview-" + hash, assessments:"not-published",
    map:"public-source-live-preview", zones:"City of Oakland, Impact Fee Zones", zone_sha256:zoneDigest};
  const contents = {
    "/": html, "/style.css":css, "/app.js":js, [zoneFile]:zones, "/health": JSON.stringify(health),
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
