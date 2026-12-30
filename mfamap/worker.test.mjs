import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {build,zoneDigest} from './build.mjs';

const {source,health} = build();
const worker = (await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))).default;
const get = async (path,settings) => worker.fetch(new Request('https://mfamap.amyc.us'+path,settings));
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
  assert.equal(health.assessments,'not-published');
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
   assert.equal(Object.keys(paths).length,12);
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
