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
  assert.ok(html.includes('/app.js?v='+version));
  assert.ok(html.includes('/style.css?v='+version));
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
    assert.equal(hash(body),hash(readFileSync(new URL(file,import.meta.url))));
    if (file==='app.js') assert.match(body.toString(), /function bindMapTheme\(map\)/);
    if (file.endsWith('.geojson')) assert.equal(hash(body),zoneDigest);
  }
});
test('GET/HEAD, revalidation, privacy and content types', async () => {
  for(const [path,type] of Object.entries({'/':'text/html','/style.css':'text/css','/app.js':'text/javascript',
    '/oakland-fee-zones.geojson':'application/geo+json','/health':'application/json'})) {
    const res=await get(path);
    assert.equal(res.status,200);
    const tag=res.headers.get('etag');
    assert.equal(tag,'"'+hash(await res.text())+'"');
    assert.equal(res.headers.get('Content-Type'),type+'; charset=utf-8');
    assert.equal(res.headers.get('Referrer-Policy'),'no-referrer');
    assert.equal(res.headers.get('X-Robots-Tag'),'noindex');
    assert.equal(res.headers.get('X-Content-Type-Options'),'nosniff');
    assert.equal(res.headers.get('X-Frame-Options'),'DENY');
    assert.equal(res.headers.get('cache-control'),path==='/health'?'no-store':'public, max-age=0, must-revalidate');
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
  for(const path of ['/assessments','/private-oakland-pilot.json','/inputs','/.git/config','/worker.mjs','/__proto__','/constructor','/%2Fapp.js','/api','/build.mjs','/app.js/map']){
    assert.equal((await get(path)).status,404);
    assert.equal(await (await get(path,{method:'HEAD'})).text(),'');
  }
  for(const method of ['POST','PUT','PATCH','DELETE']) {
    const res=await get('/',{method});
    assert.equal(res.status,405);
    assert.equal(res.headers.get('allow'),'GET, HEAD');
  }
});
