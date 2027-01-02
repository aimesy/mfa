// Build the asset-only MFAMap Worker with Node 22. Water geometry uses a version-bound static asset binding.
import assert from "node:assert/strict";
import {buildBridgeCities,buildNextBridgeCities,buildThirdBridgeCities} from "./bridge-cities.mjs";
import {createHash} from "node:crypto";
import {readFileSync, writeFileSync, mkdirSync, lstatSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {resolve, dirname, sep} from "node:path";
import {SOURCES,validateFallbrookSnapshot} from "./fallbrook-history.mjs";
import {SOURCE,validateDistrictSnapshot} from "./district-overlay.mjs";
import {WATER_SNAPSHOTS,WATER_OVERLAPS_SHA256,validateWaterSnapshot} from "./water-service-snapshots.mjs";
import {RETAIL_SNAPSHOTS,RETAIL_OVERLAPS_SHA256,RETAIL_SOURCE_KIND,validateRetailSnapshot} from "./retail-water-snapshots.mjs";

const digest = text => createHash("sha256").update(text).digest("hex");
const read = name => readFileSync(new URL(name, import.meta.url), "utf8");
const STATIC_STORAGE = "version-bound-static-assets-v1";
const STATIC_MAX_BYTES = 25 * 1024 * 1024;
const STATIC_MAX_FILES = 20000;
const staticRoute = (path,sha) => "/_map-static/"+sha+path;
const municipalIndexFile='municipal-context-index.json';
const municipalIndexBody=readFileSync(new URL('municipal-assets/'+municipalIndexFile,import.meta.url));
const municipalIndexSHA='6a31a1ce816b1e4bb3f37125523673a50d18acccf276ac174019410b540b3346';
assert.equal(digest(municipalIndexBody),municipalIndexSHA);
assert.deepEqual(municipalIndexBody,readFileSync(new URL("municipal-context-lock.json",import.meta.url)));
const municipalIndex=JSON.parse(municipalIndexBody);
assert.equal(municipalIndex.counties.length,58);
assert.equal(municipalIndex.municipal_count,483);
const municipalAssets=[{file:municipalIndexFile,sha256:municipalIndexSHA,bytes:municipalIndexBody.length},...municipalIndex.counties.map(c=>{
  assert.match(c.geoid,/^06[0-9]{3}$/); assert.equal(c.asset.file,'county-'+c.geoid+'.json');return c.asset;
})];
assert.equal(new Set(municipalAssets.map(a=>a.file)).size,59);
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
  "/water-service-snapshots.mjs":"text/javascript",
  "/water-service-place-overlaps.json":"application/json",
  ...Object.fromEntries(WATER_SNAPSHOTS.map(s=>["/"+s.id+".geojson","application/geo+json"])),
  "/retail-water-snapshots.mjs":"text/javascript",
  "/retail-water-place-overlaps.json":"application/json",
  ...Object.fromEntries(RETAIL_SNAPSHOTS.map(s=>["/"+s.id+".geojson","application/geo+json"])),
  "/municipal-context.mjs":"text/javascript",
  "/ventura-observed.mjs":"text/javascript",
  "/city-parcel.mjs":"text/javascript",
  ...Object.fromEntries(municipalAssets.map(a=>["/"+a.file,"application/json"])),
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
  districtFiles["/water-service-snapshots.mjs"]=read("water-service-snapshots.mjs");
  districtFiles["/water-service-place-overlaps.json"]=read("water-service-place-overlaps.json");
  assert.equal(digest(districtFiles["/water-service-place-overlaps.json"]),WATER_OVERLAPS_SHA256);
  const waterOverlap=JSON.parse(districtFiles["/water-service-place-overlaps.json"]);
  const externalAssets = new Map();
  for(const s of WATER_SNAPSHOTS){
    const url="/"+s.id+".geojson";
    // Exact reviewed source bytes, not JSON reserialization. Keep the full
    // source validation at build time and reuse the pinned browser digest.
    assert.match(url,/^\/water-[a-z0-9-]+\.geojson$/);
    const input=new URL(url.slice(1),import.meta.url);
    assert.ok(lstatSync(input).isFile()&&!lstatSync(input).isSymbolicLink(),"Geometry input must be a regular file");
    const body=readFileSync(input);
    assert.equal(body.length,s.bytes);assert.equal(digest(body),s.sha256);
    assert.ok(body.length>0&&body.length<=STATIC_MAX_BYTES,"Static asset exceeds Free per-file bound");
    const text=new TextDecoder("utf-8",{fatal:true}).decode(body);
    validateWaterSnapshot(s.id,JSON.parse(text),waterOverlap);
    assert.ok(!externalAssets.has(url),"Duplicate static geometry path");
    externalAssets.set(url,{path:url,assetPath:staticRoute(url,s.sha256),sha256:s.sha256,bytes:body.length,body});
  }
  districtFiles["/retail-water-snapshots.mjs"]=read("retail-water-snapshots.mjs");
  districtFiles["/retail-water-place-overlaps.json"]=read("retail-water-place-overlaps.json");
  assert.equal(digest(districtFiles["/retail-water-place-overlaps.json"]),RETAIL_OVERLAPS_SHA256);
  const retailOverlap=JSON.parse(districtFiles["/retail-water-place-overlaps.json"]);
  assert.deepEqual(RETAIL_SNAPSHOTS.map(s=>s.id).sort(),["retail-mwdoc-moulton-niguel-oid38","retail-mwdoc-santa-margarita-oid34"]);
  for(const s of RETAIL_SNAPSHOTS){
    const url="/"+s.id+".geojson";
    assert.equal(s.source_kind,RETAIL_SOURCE_KIND);
    const input=new URL(url.slice(1),import.meta.url);
    assert.ok(lstatSync(input).isFile()&&!lstatSync(input).isSymbolicLink(),"Retail geometry input must be a regular file");
    const body=readFileSync(input);
    assert.equal(body.length,s.bytes);assert.equal(digest(body),s.sha256);
    assert.ok(body.length>0&&body.length<=STATIC_MAX_BYTES,"Static retail asset exceeds Free per-file bound");
    const text=new TextDecoder("utf-8",{fatal:true}).decode(body);
    validateRetailSnapshot(s.id,JSON.parse(text),retailOverlap);
    assert.ok(!externalAssets.has(url),"Duplicate static geometry path");
    externalAssets.set(url,{path:url,assetPath:staticRoute(url,s.sha256),sha256:s.sha256,bytes:body.length,body});
  }
  districtFiles["/municipal-context.mjs"]=read("municipal-context.mjs");
  districtFiles["/ventura-observed.mjs"]=read("ventura-observed.mjs");
  districtFiles["/city-parcel.mjs"]=read("city-parcel.mjs");
  for(const a of municipalAssets){
    const url="/"+a.file,input=new URL('municipal-assets/'+a.file,import.meta.url);
    assert.ok(lstatSync(input).isFile()&&!lstatSync(input).isSymbolicLink());
    const body=readFileSync(input);
    assert.equal(digest(body),a.sha256);assert.equal(body.length,a.bytes);assert.ok(body.length>0&&body.length<=STATIC_MAX_BYTES);
    assert.ok(!externalAssets.has(url));externalAssets.set(url,{path:url,assetPath:staticRoute(url,a.sha256),sha256:a.sha256,bytes:a.bytes,body});
  }
  assert.ok(externalAssets.size<=STATIC_MAX_FILES,"Too many Free static assets");
  const staticPaths = Object.fromEntries([
    ...Object.entries({[zoneFile]:zones, ...districtFiles}).map(([path,body])=>[path, '/assets/'+digest(body)+path]),
    ...Array.from(externalAssets,([path,a])=>[path,'/assets/'+a.sha256+path]),
  ]);
  const fireRaw=read("published-fire-options.json");
  assert.equal(digest(fireRaw),"04b18a1f606a6e5e1315d9e672391637ec29f5bf4eeaaedc67567e51b97f7154");
  const fireOptions=JSON.parse(fireRaw);
  assert.equal(fireOptions.official_apn_verification_link,"https://www.sandiego.gov/sites/default/files/citywide_dif_calculator.xlsx");
  assert.equal(fireOptions.source.url,"https://www.sandiego.gov/sites/default/files/feeschedule.pdf");
  const cityRegistry=JSON.parse(read("city-estimates-lock.json"));
  const cityEstimates=Object.fromEntries(Object.entries(cityRegistry).map(([mode,r])=>{
    assert.match(mode,/^[a-z][a-z-]+$/);
    const raw=read(r.scenario_file), geo=read(r.geometry_file);
    assert.equal(digest(raw),r.scenario_sha256); assert.equal(digest(geo),r.geometry_sha256);
    const obj=JSON.parse(raw), scenarios=obj.cities||[obj.city], boundary=JSON.parse(geo);
    assert.equal(scenarios.length,1);
    const scenario=scenarios[0];
    assert.equal(scenario.geoid,boundary.features[0].properties.GEOID);
    assert.equal(scenario.geometry.geometry_sha256,r.geometry_sha256);
    assert.equal(scenario.actual_assessment,null);
    function validateRows(rows,subtotal){
      assert.ok(Array.isArray(rows)&&rows.length>0);
      assert.equal(rows.reduce((sum,row)=>{assert.ok(Number.isSafeInteger(row.cents_per_dwelling_unit)&&row.cents_per_dwelling_unit>0);assert.match(row.source_sha256,/^[a-f0-9]{64}$/);assert.match(row.official_source_url,/^https:\/\//);assert.ok(Number.isSafeInteger(row.physical_pdf_page)&&row.physical_pdf_page>0&&row.printed_row);return sum+row.cents_per_dwelling_unit;},0),subtotal);
      assert.equal(new Set(rows.map(row=>row.name)).size,rows.length);
    }
    if(scenario.bands){
      assert.equal(obj.schema_version,2);
      assert.equal(scenario.bands.length,30);
      assert.equal(scenario.held_endpoint_rows.length,2);
      scenario.bands.forEach((band,i)=>{
        assert.equal(band.min_unit_sf,1001+i*50);assert.equal(band.max_unit_sf,1050+i*50);
        assert.deepEqual(band.components.map(row=>row.name),['Park DIF','Library DIF','Mobility DIF']);
        assert.ok(band.components.every(row=>row.source_sha256===scenario.source_sha256));
        validateRows(band.components,band.subtotal_cents_per_unit);
        if(mode==="san-diego"){
          assert.equal(fireOptions.bands.length,30);
          const option=fireOptions.bands[i];
          assert.equal(option.min_sf,band.min_unit_sf);assert.equal(option.max_sf,band.max_unit_sf);
          assert.equal(option.other_three_partial_cents,band.subtotal_cents_per_unit);
          assert.equal(option.printed_row,band.components[0].printed_row);
          assert.equal(fireOptions.source.source_sha256,scenario.source_sha256);
          assert.equal(fireOptions.source.fiscal_review_start,scenario.start_date);
          assert.equal(fireOptions.source.fiscal_review_end,scenario.review_window_end);
          assert.deepEqual(option.alternatives.map(a=>a.name),["Fire DIF (standard)","Fire DIF (Underserved)"]);
          assert.deepEqual(option.alternatives.map(a=>a.current_rate_cents_per_dwelling_unit),band.excluded_fire_alternatives_cents);
          for(const a of option.alternatives)assert.equal(a.conditional_selected_four_subtotal_cents,band.subtotal_cents_per_unit+a.current_rate_cents_per_dwelling_unit);
        }
      });
    }else validateRows(scenario.components,scenario.subtotal_cents_per_unit);
    if(mode==="san-diego")scenario.fire_options=fireOptions;
    return [mode,{scenario,boundary}];
  }));
  const extras=buildBridgeCities(read("bridge-city-scenarios.json"),municipalIndex,file=>readFileSync(new URL("municipal-assets/"+file,import.meta.url)));
  const more=buildNextBridgeCities(read("bridge-next-scenarios.json"),municipalIndex,file=>readFileSync(new URL("municipal-assets/"+file,import.meta.url)));
  const third=buildThirdBridgeCities(read("bridge-third-scenarios.json"),municipalIndex,file=>readFileSync(new URL("municipal-assets/"+file,import.meta.url)));
  for(const [mode,entry] of [...Object.entries(extras),...Object.entries(more),...Object.entries(third)]){assert.ok(!Object.hasOwn(cityEstimates,mode));cityEstimates[mode]=entry;}
  assert.equal(new Set(Object.values(cityEstimates).map(r=>r.scenario.geoid)).size,Object.keys(cityEstimates).length);
  const sourceJS = read("app.js")
    .replace("const CHICO = null; // BUILD_CHICO", "const CHICO = Object.freeze(" + JSON.stringify(cityEstimates) + ");");
  const marker = "const ASSET_PATHS = null; // BUILD_ASSET_PATHS";
  assert.equal(sourceJS.split(marker).length,2);
  const js = sourceJS.replace(marker, "const ASSET_PATHS = Object.freeze("+JSON.stringify(staticPaths)+");");
  const css = read("style.css");
  let html = read("index.html");
  const cityOptions=Object.entries(cityEstimates).map(([mode,{scenario}])=>{assert.match(scenario.geometry.name,/^[A-Za-z ]+$/);return '<option value="'+mode+'">'+scenario.geometry.name+' impact-fee estimate (partial)</option>';}).join('');
  assert.equal(html.split('<!-- BUILD_CITY_ESTIMATE_OPTIONS -->').length,2);
  html=html.replace('<!-- BUILD_CITY_ESTIMATE_OPTIONS -->',cityOptions);
  for (const name of ["theme.css","theme-bar.css","bug-report.css","theme.js","bug-report.js"]) {
    assert.equal(html.split('https://aimesy.github.io/themes/src/' + name + '"').length, 2, name);
  }
  assert.match(html, /<output\s+[^>]*id="zone"/);
  assert.doesNotMatch(html, /<select\s+[^>]*id="zone"|select zone|confirm manually|challenge-platform|cf_chl/i);
  assert.match(js, /oakland-fee-zones\.geojson/);
  assert.ok(js.includes(zoneDigest));
  const hash = digest([html, css, js, zones, ...Object.values(districtFiles), STATIC_STORAGE,
    ...Array.from(externalAssets.values(),a=>JSON.stringify([a.path,a.assetPath,a.sha256,a.bytes])),
    exactAssetBody.toString(), fetchAsset.toString()].map(digest).join("\n")).slice(0,16);
  for (const asset of ["/style.css","/app.js"]) {
    assert.equal(html.split('"' + asset + '"').length, 2);
    const body = asset === "/app.js" ? js : css;
    const versionPath = "/assets/" + digest(body) + asset;
    const sri = createHash("sha256").update(body).digest("base64");
    html = html.replace('"'+asset+'"','"'+versionPath+'" integrity="sha256-'+sri+'"');
  }
  const health = {status:"ok", release:"oakland-public-preview-" + hash, assessments:"no-rehosted-ledger", conditional_fire_options:{san_diego:"two mutually exclusive published rate alternatives; no classified or actual rate; three-fee subtotal preserved"}, parcel_context:{fresno:"bounded public APN and whole-city GIS check",san_diego:"bounded public APN and whole-city GIS check; fire alternative unknown"}, observed_permit_fees:{ventura:"live exact public unique APN/permit joins; individual observed fee entries, no payment or total inference"}, municipal_context:{vintage:"2026 TIGER/Line",counties:58,incorporated_places:483,scope:"geographic context only",index_sha256:municipalIndexSHA}, point_estimates:{oakland:"three impact fees; parcel or point as labeled",...Object.fromEntries(Object.entries(cityEstimates).map(([mode,{scenario}])=>[mode,(scenario.bands?scenario.bands[0].components.length+" selected city components; one dwelling, 1001–2500 whole sq ft":scenario.components.length+" selected city components; point only")]))},
    map:"public-source-live-preview", zones:"City of Oakland, Impact Fee Zones", zone_sha256:zoneDigest, district_boundary:"reviewed-tax-fund-jurisdiction-only", district_sha256:digest(districtFiles["/rainbow-district.geojson"]),water_snapshots:"selected-verified-drinking-water-source-records",water_asset_storage:STATIC_STORAGE,water_snapshot_sha256:Object.fromEntries(WATER_SNAPSHOTS.map(s=>[s.pwsid,s.sha256])),regional_retail_water_snapshots:RETAIL_SOURCE_KIND,regional_retail_water_snapshot_sha256:Object.fromEntries(RETAIL_SNAPSHOTS.map(s=>[s.id,s.sha256])),regional_retail_water_overlap_sha256:RETAIL_OVERLAPS_SHA256};
  const contents = {
    "/": html, "/style.css":css, "/app.js":js, [zoneFile]:zones, ...districtFiles, "/health": JSON.stringify(health),
  };
  const result = Object.entries(contents).map(([url, body]) =>
    [url, {body, type:type[url] + "; charset=utf-8", digest:digest(body), tag:'"' + digest(body) + '"'}]);
  for(const [url,a] of externalAssets) result.push([url,{assetPath:a.assetPath,bytes:a.bytes,type:type[url]+"; charset=utf-8",digest:a.sha256,tag:'"'+a.sha256+'"'}]);
  const source = "const assets = new Map(" + JSON.stringify(result) + ");\n" +
    exactAssetBody.toString()+"\n"+fetchAsset.toString() + "\nexport default { fetch: fetchAsset };\n";
  return { source, health, externalAssets };

}

// Only these public routes exist. No general file server, private records, proxy or query logging.
// Enforce exact length even if the binding omits Content-Length. Retain
// the final chunk until EOF so an oversized/truncated stream cannot complete.
// The version-specific asset manifest binds source SHA at build/upload time;
// the browser independently verifies every GeoJSON byte before display.
function exactAssetBody(body,expected,signal) {
  const reader=body.getReader();let seen=0,pending=null,finished=false;
  const stop=()=>{void reader.cancel().catch(()=>{});};
  const cleanup=()=>signal?.removeEventListener("abort",stop);
  signal?.addEventListener("abort",stop,{once:true});
  return new ReadableStream({
    async pull(controller){
      try{
        for(;;){
          if(signal?.aborted)throw Error("Asset request canceled");
          const {done,value}=await reader.read();
          if(signal?.aborted)throw Error("Asset request canceled");
          if(done){
            if(seen!==expected||!pending)throw Error("Incomplete asset body");
            controller.enqueue(pending);pending=null;finished=true;cleanup();reader.releaseLock();controller.close();return;
          }
          if(!(value instanceof Uint8Array))throw Error("Unexpected asset chunk");
          if(!value.byteLength)continue;
          seen+=value.byteLength;if(seen>expected)throw Error("Oversized asset body");
          const prev=pending;pending=value;
          if(prev){controller.enqueue(prev);return;}
        }
      }catch(e){finished=true;cleanup();try{await reader.cancel();}catch{}try{reader.releaseLock();}catch{}controller.error(e);}
    },
    async cancel(){if(!finished){finished=true;cleanup();try{await reader.cancel();}finally{reader.releaseLock();}}}
  },{highWaterMark:0});
}
async function fetchAsset(request,env) {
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
  const url = new URL(request.url), path = url.pathname;
  // A path (not a query alone) prevents query-normalizing intermediary cache
  // policies from mixing releases. Old version paths never alias new bytes.
  const versionMatch = /^\/assets\/([0-9a-f]{64})(\/[a-z0-9-]+\.(?:js|mjs|css|geojson|json))$/.exec(path);
  const candidate = versionMatch ? assets.get(versionMatch[2]) : assets.get(path);
  const retry = versionMatch && url.search && versionMatch[2].endsWith(".mjs") && /^\?retry=(?:[2-9]|[1-9][0-9]+)$/.test(url.search);
  const file = versionMatch && (candidate?.digest !== versionMatch[1] || (url.search && !retry)) ? null : candidate;
  if (!file) return new Response(head ? null : "Not found", {status:404,headers});
  headers["Content-Type"] = file.type;
  headers["ETag"] = file.tag;
  // Canonical compatibility routes and explicit retries never create a fresh
  // shared cache entry. Only exact content-addressed no-query URLs are immutable.
  if (versionMatch && !url.search) headers["Cache-Control"] = "public, max-age=31536000, immutable";
  const notModified = request.headers.get("If-None-Match") === file.tag;
  if (file.assetPath) {
    // Only the already-allowlisted path maps to the version-local binding.
    // Never forward caller headers, Range, Origin, cookies or credentials.
    const fail = () => new Response(head ? null : "Verified asset unavailable", {status:503,headers:{
      "X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer",
      "X-Frame-Options":"DENY","X-Robots-Tag":"noindex","Cache-Control":"no-store",
      "Content-Type":"text/plain; charset=utf-8",
    }});
    let upstream;
    try {
      if (!env?.ASSETS || typeof env.ASSETS.fetch !== "function" || request.signal.aborted) return fail();
      const fromBinding=method=>env.ASSETS.fetch(new Request("https://assets.local"+file.assetPath,{
        method,headers:{"Accept-Encoding":"identity"},redirect:"manual",signal:request.signal,
      }));
      const acceptable=r=>{
        const len=r.headers.get("Content-Length"),encoding=r.headers.get("Content-Encoding");
        return r.status===200&&!r.headers.has("Location")&&(!encoding||encoding.toLowerCase()==="identity")&&
          (len===null||len===String(file.bytes))&&!request.signal.aborted;
      };
      upstream=await fromBinding(head||notModified?"HEAD":"GET");
      if(!acceptable(upstream)){await upstream.body?.cancel();return fail();}
      if(head||notModified){
        // Some static bindings omit HEAD Content-Length. Only a successful
        // no-length HEAD warrants one sanitized GET; consume bounded chunks
        // without buffering, proving size before returning HEAD/304.
        if(upstream.headers.get("Content-Length")===null){
          await upstream.body?.cancel();upstream=await fromBinding("GET");
          if(!acceptable(upstream)||!upstream.body){await upstream.body?.cancel();return fail();}
          const reader=exactAssetBody(upstream.body,file.bytes,request.signal).getReader();
          try {while(!(await reader.read()).done) { /* discard verified-size chunks */ }}
          finally {reader.releaseLock();}
          if(request.signal.aborted)return fail();
        }else await upstream.body?.cancel();
        return new Response(null,{status:notModified?304:200,headers});
      }
      if(!upstream.body)return fail();
      return new Response(exactAssetBody(upstream.body,file.bytes,request.signal),{headers});
    } catch { try{await upstream?.body?.cancel();}catch{}return fail(); }
  }
  if (notModified) return new Response(null, {status:304,headers});
  return new Response(head ? null : file.body, {headers});
}

// The generated asset inventory is intentionally outside the public asset
// directory. Only exact reviewed source geometry files are copied there.
export function writeBuild(output,assetDirectory) {
  const {source,health,externalAssets}=build();
  const out=resolve(output),dir=resolve(assetDirectory),manifestPath=out+".assets.json";
  assert.ok(out!==dir&&!out.startsWith(dir+sep)&&!dir.startsWith(out+sep),"Output directory overlaps Worker");
  mkdirSync(dir,{recursive:false});
  const entries=[];
  for(const a of externalAssets.values()){
    const path=resolve(dir,a.assetPath.slice(1));
    assert.ok(path.startsWith(dir+sep));
    mkdirSync(dirname(path),{recursive:true});writeFileSync(path,a.body,{flag:"wx"});
    assert.equal(digest(readFileSync(path)),a.sha256);
    entries.push({canonicalPath:a.path,versionPath:"/assets/"+a.sha256+a.path,bindingPath:a.assetPath,sha256:a.sha256,bytes:a.bytes});
  }
  const manifest={storage:STATIC_STORAGE,release:health.release,worker_sha256:digest(source),file_count:entries.length,total_bytes:entries.reduce((n,a)=>n+a.bytes,0),files:entries};
  writeFileSync(out,source,{flag:"wx"});
  writeFileSync(manifestPath,JSON.stringify(manifest,null,2)+"\n",{flag:"wx"});
  return {source,health,manifest};
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  assert.equal(process.argv.length,4,"node build.mjs <output-worker.mjs> <fresh-static-asset-directory>");
  const {source,health,manifest}=writeBuild(process.argv[2],process.argv[3]);
  console.log(health.release,digest(source),manifest.file_count+" static assets",manifest.total_bytes+" bytes");
}
