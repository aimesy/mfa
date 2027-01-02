import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {build,zoneDigest} from './build.mjs';
import {WATER_SNAPSHOTS,verifyWaterSnapshot} from './water-service-snapshots.mjs';
import {RETAIL_SNAPSHOTS,RETAIL_OVERLAPS_SHA256,RETAIL_SOURCE_KIND} from './retail-water-snapshots.mjs';

const {source,health,externalAssets} = build();
const worker = (await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))).default;
const byStorage=new Map([...externalAssets.values()].map(a=>[a.assetPath,a]));
const env={ASSETS:{fetch:async request=>{
  const u=new URL(request.url),a=byStorage.get(u.pathname);assert(a,"Only reviewed storage asset");
  assert.equal(u.origin,"https://assets.local");assert.equal(u.search,"");
  assert.deepEqual([...request.headers],[["accept-encoding","identity"]]);
  assert.ok(["GET","HEAD"].includes(request.method));
  return new Response(request.method==="HEAD"?null:a.body,{headers:{"Content-Length":String(a.bytes),"ETag":"provider-only"}});
}}};
const get = async (path,settings,bindings=env) => worker.fetch(new Request('https://mfamap.amyc.us'+path,settings),bindings);
const hash = x => createHash('sha256').update(x).digest('hex');
test('reproducible build serves reviewed public files only', async () => {
  assert.equal(hash(build().source),hash(source));
  const version = health.release.split('-').at(-1);
  assert.equal(version.length,16);
  const html = await (await get('/')).text();
  assert.match(html,/\/assets\/[a-f0-9]{64}\/app.js" integrity="sha256-/);
  assert.match(html,/\/assets\/[a-f0-9]{64}\/style.css" integrity="sha256-/);
  assert.match(html,/<output id="zone"/);
  assert.doesNotMatch(html, /<select [^>]*id="zone"|<option [^>]*>Zone \d/);
  assert.ok(html.includes('data-theme-toggle'));
  assert.ok(html.includes('id="mapZone"'));
  assert.ok(html.includes('id="actual"'));
  assert.deepEqual(await (await get('/health')).json(),health);
  assert.equal(health.assessments,'no-rehosted-ledger');
  assert.equal(health.zone_sha256,zoneDigest);
  for(const file of ['app.js','style.css','oakland-fee-zones.geojson']) {
    const body=Buffer.from(await (await get('/'+file+'?v='+version)).arrayBuffer());
    if(file!=='app.js')assert.equal(hash(body),hash(readFileSync(new URL(file,import.meta.url))));
    const addressed=await get('/assets/'+hash(body)+'/'+file);assert.equal(addressed.status,200);assert.deepEqual(Buffer.from(await addressed.arrayBuffer()),body);assert.equal(addressed.headers.get('cache-control'),'public, max-age=31536000, immutable');
    if (file==='app.js') assert.match(body.toString(), /function bindMapTheme\(map\)/);
    if (file.endsWith('.geojson')) assert.equal(hash(body),zoneDigest);
  }
});
test('GET/HEAD, revalidation, privacy and content types', async () => {
  for(const [path,type] of Object.entries({'/':'text/html','/style.css':'text/css','/app.js':'text/javascript',
    '/oakland-fee-zones.geojson':'application/geo+json','/district-overlay.mjs':'text/javascript','/rainbow-district.geojson':'application/geo+json','/rainbow-place-intersections.json':'application/json','/fallbrook-history.mjs':'text/javascript','/fallbrook-2019-district.geojson':'application/geo+json','/fallbrook-2019-sewer.geojson':'application/geo+json','/health':'application/json'})) {
    const res=await get(path);
    assert.equal(res.status,200);
    const tag=res.headers.get('etag');
    assert.equal(tag,'"'+hash(await res.text())+'"');
    assert.equal(res.headers.get('Content-Type'),type+'; charset=utf-8');
    assert.equal(res.headers.get('Referrer-Policy'),'no-referrer');
    assert.equal(res.headers.get('X-Robots-Tag'),'noindex');
    assert.equal(res.headers.get('X-Content-Type-Options'),'nosniff');
    assert.equal(res.headers.get('X-Frame-Options'),'DENY');
    assert.equal(res.headers.get('cache-control'),'no-store');
    assert.equal(res.headers.get('set-cookie'),null);
    const head=await get(path,{method:'HEAD'});
    assert.equal(head.status,200);
    assert.equal(head.headers.get('etag'),tag);
    assert.equal(await head.text(),'');
    const same=await get(path,{headers:{'If-None-Match':tag}});
    assert.equal(same.status,304);
    assert.equal(await same.text(),'');
    assert.equal((await get(path,{headers:{'If-None-Match':'"outdated"'}})).status,200);
  }
});
test('no arbitrary paths, private exports or write endpoints',async () => {
  for(const path of ['/assessments','/324-raw-geometry.geojson','/private-oakland-pilot.json','/inputs','/.git/config','/worker.mjs','/__proto__','/constructor','/%2Fapp.js','/api','/build.mjs','/app.js/map']){
    assert.equal((await get(path)).status,404);
    assert.equal(await (await get(path,{method:'HEAD'})).text(),'');
  }
  for(const method of ['POST','PUT','PATCH','DELETE']) {
    const res=await get('/',{method});
    assert.equal(res.status,405);
    assert.equal(res.headers.get('allow'),'GET, HEAD');
  }
});

test('district overlay source identity, scope and separate mode wiring',async()=>{
  assert.equal(hash(await (await get('/rainbow-district.geojson')).text()),'021e687fa5cadcf37a4efc8ed8ebc3086464b5810b3fa4ea8b06c3557d6077fb');
  assert.equal(hash(await (await get('/rainbow-place-intersections.json')).text()),'05cdc3bd2aed61349ef5b0dd7b65307b169d9184105ec5d151a8147b4825ff7a');
  const html=await (await get('/')).text();
  assert.match(html,/id="district-panel" hidden/);
  assert.match(html,/id="oakland-panel"/);
  assert.match(html,/id="map-mode"/);
  assert.match(html,/Fallbrook Public Utility District boundary is held/);
  const js=await (await get('/app.js')).text();
  assert.match(js,/mapMode === 'oakland'\) lookup/);
  assert.match(js,/async function lookup\(lng,lat\) \{\s+if \(mapMode !== 'oakland'\) return/);
  assert.match(html,/id="district-retry"[^>]*hidden/);
  assert.equal(health.district_boundary,'reviewed-tax-fund-jurisdiction-only');
  assert.equal(health.zone_sha256,zoneDigest);
});

test('historical public geometry routes contain exact reviewed source bytes and no records',async()=>{
 const {SOURCES}=await import('./fallbrook-history.mjs');
 for(const s of SOURCES){
  const r=await get('/'+s.id+'.geojson'); assert.equal(r.status,200);
  const body=await r.text(); assert.equal(hash(body),s.sha);
  const d=JSON.parse(body); assert.equal(d.features.length,1);
  assert.deepEqual(d.features[0].properties,{OBJECTID:1});
 }
 const html=await (await get('/')).text();
 assert.match(html,/last edited September 30, 2019/);
 assert.match(html,/invalid 2026 county polygon remains withheld/);
 for(const path of ['/73-metadata.json','/67-metadata.json','/4eb40ba418af482d99e8af06a3beb464.json','/audit-fallbrook.py'])assert.equal((await get(path)).status,404);
});

 test('content-addressed routing, native retry and exact HTML integrity',async()=>{
   const html=await (await get('/')).text();
   for(const file of ['app.js','style.css']){
     const match=html.match(new RegExp('(?:src|href)="(/assets/([a-f0-9]{64})/'+file+')" integrity="sha256-([^"]+)"'));
     assert.ok(match);const data=Buffer.from(await (await get(match[1])).arrayBuffer());assert.equal(hash(data),match[2]);
     assert.equal(createHash('sha256').update(data).digest('base64'),match[3]);
   }
   const app=await (await get('/app.js')).text();const paths=JSON.parse(app.match(/const ASSET_PATHS = Object.freeze\(([^;]+)\);/)[1]);
   assert.equal(Object.keys(paths).length,13+WATER_SNAPSHOTS.length+RETAIL_SNAPSHOTS.length+59);
   for(const [canonical,address] of Object.entries(paths)){
     const ordinary=await get(canonical);const bytes=Buffer.from(await ordinary.arrayBuffer());
     assert.equal(address,'/assets/'+hash(bytes)+canonical);
     const versioned=await get(address);assert.equal(versioned.status,200);assert.deepEqual(Buffer.from(await versioned.arrayBuffer()),bytes);
     assert.equal((await get(address,{method:'HEAD'})).headers.get('etag'),ordinary.headers.get('etag'));
     assert.equal((await get(address,{headers:{'If-None-Match':ordinary.headers.get('etag')}})).status,304);
     const wrong=await get('/assets/'+'0'.repeat(64)+canonical);assert.equal(wrong.status,404);assert.equal(wrong.headers.get('cache-control'),'no-store');
     assert.equal((await get(address+'?unexpected=1')).status,404);
     if(canonical.endsWith('.mjs')){
       const retry=await get(address+'?retry=2');assert.equal(retry.status,200);assert.equal(retry.headers.get('cache-control'),'no-store');assert.deepEqual(Buffer.from(await retry.arrayBuffer()),bytes);
       assert.equal((await get(address+'?retry=1')).status,404);
     }
   }
   for(const path of ['/', '/health','/build.mjs','/private.json'])assert.equal((await get('/assets/'+'0'.repeat(64)+path)).status,404);
 });

test('selected drinking-water snapshot assets are pinned, scoped, and not a fee resolver',async()=>{
  const {WATER_SNAPSHOTS,WATER_OVERLAPS_SHA256}=await import('./water-service-snapshots.mjs');
  assert.equal(health.water_snapshots,'selected-verified-drinking-water-source-records');
  assert.deepEqual(health.water_snapshot_sha256,Object.fromEntries(WATER_SNAPSHOTS.map(s=>[s.pwsid,s.sha256])));
  const html=await(await get('/')).text(),js=await(await get('/app.js')).text();
  assert.match(html,/id="water-panel" hidden/);assert.match(html,/Geometric area intersections, not a list of customers/);
  for(const s of WATER_SNAPSHOTS){
    const r=await get('/'+s.id+'.geojson'),body=await r.text();
    assert.equal(hash(body),s.sha256);assert.equal(r.headers.get('Content-Type'),'application/geo+json; charset=utf-8');
    assert.equal(JSON.parse(body).features[0].properties.BOUNDARY_TYPE,'Water Service Area');
    assert.ok(html.includes('value="'+s.id+'"'));assert.ok(js.includes('/assets/'+s.sha256+'/'+s.id+'.geojson'));
  }
  assert.equal(hash(await(await get('/water-service-place-overlaps.json')).text()),WATER_OVERLAPS_SHA256);
  for(const path of ['/elsinore.geojson','/north-marin-main.geojson','/water-service-snapshots.test.mjs','/snapshot-descriptors.json','/source-planning-proof.json'])assert.equal((await get(path)).status,404);
});

test('external storage contains only exact selected official geometry, no direct binding paths',async()=>{
  assert.equal(externalAssets.size,WATER_SNAPSHOTS.length+RETAIL_SNAPSHOTS.length+59);
  assert.equal(health.water_asset_storage,'version-bound-static-assets-v1');
  for(const s of WATER_SNAPSHOTS){
    const p='/'+s.id+'.geojson',a=externalAssets.get(p);
    assert.ok(a);assert.equal(a.assetPath,'/_map-static/'+s.sha256+p);
    assert.equal(a.bytes,s.bytes);assert.equal(hash(a.body),s.sha256);
    assert.deepEqual(a.body,readFileSync(new URL(p.slice(1),import.meta.url)));
    assert.ok(!source.includes(JSON.stringify(a.body.toString('utf8'))),'Geometry is not embedded in Worker code');
    assert.equal((await get(a.assetPath)).status,404);
  }
});
test('binding requests are exact, sanitized, and errors never carry immutable success headers',async()=>{
  const a=[...externalAssets.values()][0],p='/assets/'+a.sha256+a.path;let calls=0;
  const bind=fn=>({ASSETS:{fetch:async r=>{calls++;return fn(r);}}});
  const verified=bind(r=>{assert.equal(new URL(r.url).pathname,a.assetPath);assert.deepEqual([...r.headers],[["accept-encoding","identity"]]);assert.equal(r.method,"GET");return new Response(a.body,{headers:{"Content-Length":String(a.bytes),"Access-Control-Allow-Origin":"*","Set-Cookie":"should-not-forward","Location-Extra":"ignored","ETag":"provider"}});});
  const ok=await get(p,{headers:{Range:"bytes=0-3",Origin:"https://other.example",Cookie:"ignore",Authorization:"ignore","If-None-Match":'"not-old"'}},verified);
  assert.equal(ok.status,200);assert.equal(hash(new Uint8Array(await ok.arrayBuffer())),a.sha256);assert.equal(ok.headers.get("etag"),'"'+a.sha256+'"');assert.equal(ok.headers.get("access-control-allow-origin"),null);assert.equal(ok.headers.get("set-cookie"),null);assert.equal(calls,1);
  for(const badPath of [a.assetPath,'/assets/'+'0'.repeat(64)+a.path,p+'?bad=1','/assets/'+a.sha256+'/private.geojson']){
    const r=await get(badPath,{},verified);assert.equal(r.status,404);assert.equal(r.headers.get("cache-control"),"no-store");
  }
  assert.equal((await get(p,{method:"POST"},verified)).status,405);assert.equal(calls,1);
  for(const [name,binding] of [
    ["missing",{}],["throws",bind(()=>{throw Error("unavailable");})],
    ["404",bind(()=>new Response("missing",{status:404}))],
    ["redirect",bind(()=>new Response(null,{status:302,headers:{Location:"https://other.example"}}))],
    ["unexpected location",bind(()=>new Response(a.body,{headers:{Location:"https://other.example"}}))],
    ["encoded",bind(()=>new Response(a.body,{headers:{"Content-Encoding":"gzip"}}))],
    ["size",bind(()=>new Response(a.body,{headers:{"Content-Length":String(a.bytes+1)}}))],
    ["empty",bind(()=>new Response(null,{status:200}))],
  ]){
    const r=await get(p,{},binding);assert.equal(r.status,503,name);assert.equal(r.headers.get("cache-control"),"no-store",name);assert.equal(r.headers.get("etag"),null,name);
  }
  for(const headers of [{},{"If-None-Match":'"'+a.sha256+'"'}]){
    const r=await get(p,{method:"HEAD",headers},bind(()=>new Response(null,{status:200})));
    assert.equal(r.status,503);assert.equal(r.headers.get("cache-control"),"no-store");assert.equal(await r.text(),"");
  }
});
test('HEAD without provider length falls back to one bounded GET before HEAD or 304',async()=>{
  const a=[...externalAssets.values()][0],p='/assets/'+a.sha256+a.path,tag='"'+a.sha256+'"';
  for(const settings of [{method:"HEAD"},{headers:{"If-None-Match":tag}}]){
    for(const [body,status] of [[a.body,settings.method?200:304],[a.body.subarray(0,a.bytes-1),503],[Buffer.concat([a.body,Buffer.from([1])]),503]]){
      const methods=[],binding={ASSETS:{fetch:async r=>{methods.push(r.method);return new Response(r.method==="HEAD"?null:body);}}};
      const result=await get(p,settings,binding);assert.equal(result.status,status);assert.deepEqual(methods,["HEAD","GET"]);
      if(status===503){assert.equal(result.headers.get("cache-control"),"no-store");assert.equal(result.headers.get("etag"),null);}
      else {assert.equal(result.headers.get("etag"),tag);assert.equal(await result.text(),"");}
    }
    const methods=[],binding={ASSETS:{fetch:async r=>{methods.push(r.method);return new Response(null,{headers:{"Content-Length":String(a.bytes+1)}});}}};
    assert.equal((await get(p,settings,binding)).status,503);assert.deepEqual(methods,["HEAD"]);
  }
});
test('external body length is enforced before stream completion; browser remains digest gate',async()=>{
  const a=[...externalAssets.values()][0],p='/assets/'+a.sha256+a.path;
  const bind=body=>({ASSETS:{fetch:async()=>new Response(body,{headers:{"Content-Length":String(a.bytes)}})}});
  for(const body of [a.body.subarray(0,a.bytes-1),Buffer.concat([a.body,Buffer.from([1])])]){
    const r=await get(p,{},bind(body));assert.equal(r.status,200);
    await assert.rejects(r.arrayBuffer());
  }
  // A same-length wrong payload cannot establish reviewed map geometry even
  // if a storage provider were to mis-serve it at an immutable version path.
  const bad=Buffer.from(a.body);bad[0]^=1;
  const r=await get(p,{},bind(bad));const bytes=new Uint8Array(await r.arrayBuffer());
  const id=a.path.slice(1,-'.geojson'.length);const overlap=readFileSync(new URL('./water-service-place-overlaps.json',import.meta.url));
  await assert.rejects(verifyWaterSnapshot(id,bytes,new Uint8Array(overlap)));
});

test('separate regional retail source health and hidden static routes',async()=>{
  assert.equal(health.regional_retail_water_snapshots,RETAIL_SOURCE_KIND);
  assert.equal(health.regional_retail_water_overlap_sha256,RETAIL_OVERLAPS_SHA256);
  assert.deepEqual(health.regional_retail_water_snapshot_sha256,Object.fromEntries(RETAIL_SNAPSHOTS.map(s=>[s.id,s.sha256])));
  assert.deepEqual(health.water_snapshot_sha256,Object.fromEntries(WATER_SNAPSHOTS.map(s=>[s.pwsid,s.sha256])));
  assert.equal(WATER_SNAPSHOTS.length,163);assert.equal(RETAIL_SNAPSHOTS.length,2);
  const html=await(await get('/')).text();assert.match(html,/MWDOC regional retail water — dated 2022 snapshots/);
  for(const s of RETAIL_SNAPSHOTS){
    const p='/'+s.id+'.geojson',a=externalAssets.get(p);assert.ok(a);assert.equal(a.bytes,s.bytes);assert.equal(hash(a.body),s.sha256);
    const r=await get('/assets/'+s.sha256+p);assert.equal(r.status,200);assert.equal(hash(new Uint8Array(await r.arrayBuffer())),s.sha256);assert.equal(r.headers.get('cache-control'),'public, max-age=31536000, immutable');assert.equal((await get(a.assetPath)).status,404);
    assert.equal((await get('/assets/'+'0'.repeat(64)+p)).status,404);assert.ok(html.includes('value="'+s.id+'"'));
  }
  assert.equal(hash(await(await get('/retail-water-place-overlaps.json')).text()),RETAIL_OVERLAPS_SHA256);
  assert.equal((await get('/retail-mwdoc-irvine-ranch-oid45.geojson')).status,404);
});
