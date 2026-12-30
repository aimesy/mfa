const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Integration harness for the actual browser entrypoint. Map/district/parcel
// responses are controlled to test timing and failures without public traffic.
class Element {
  constructor(value='') {
    this.value = value; this.textContent = ''; this.dataset = {}; this.hidden = false;
    this.children = []; this.attributes = {}; this.handlers = {}; this.validity = {};
  }
  get valueAsNumber() { return this.value === '' ? NaN : Number(this.value); }
  addEventListener(event, fn) { this.handlers[event] = fn; }
  setAttribute(key, value) { this.attributes[key] = value; }
  replaceChildren() { this.children = []; }
  append(...values) { this.children.push(...values); }
  insertRow() {
    const row = new Element(); row.insertCell = () => { const cell = new Element(); row.append(cell); return cell; };
    this.append(row); return row;
  }
  fire(event) { this.handlers[event]?.({currentTarget:this}); }
  click() { return this.onclick?.(); }
  focus() { this.focused=true; }
}
class MapFixture {
  constructor() { this.events = {}; this.sources = new global.Map(); this.layers = new global.Map(); this.removed = false; this.renderReady=true; }
  on(event, fn) { this.events[event] = fn; }
  emit(event, payload={}) { this.events[event]?.(payload); }
  addControl() {}
  addSource(id, {data}) {
    if (this.sources.has(id)) throw new Error('duplicate source');
    this.sources.set(id,{data,setData(next) { this.data = next; }});
  }
  getSource(id) { return this.sources.get(id); }
  addLayer(layer) {
    if(this.failDistrictLayer && layer.id.startsWith('reviewed-rainbow')) throw new Error('layer failed');
    if(this.failWaterLayer && layer.id.startsWith('water-'))throw Error('water layer failed');
    if(this.layers.has(layer.id)) throw new Error('duplicate layer');
    this.layers.set(layer.id,layer);
  }
  getLayer(id) { return this.layers.get(id); }
  removeLayer(id) { this.layers.delete(id); }
  removeSource(id) { this.sources.delete(id); }
  setLayoutProperty(id,key,value) {
    if (this.failHide && value === 'none') throw new Error('hide failed');
    this.layers.get(id).layout[key] = value;
  }
  getLayoutProperty(id,key) { return this.layers.get(id)?.layout?.[key]; }
  isSourceLoaded(id) { return this.sources.has(id); }
  queryRenderedFeatures({layers}) { return this.renderReady&&layers.every(id=>this.getLayoutProperty(id,'visibility')==='visible')?[{}]:[]; }
  fitBounds(bounds) { assert.ok(Array.isArray(bounds) && bounds.length===2); this.bounds = bounds; }
  jumpTo(view) { this.view = view; }
  isStyleLoaded() { return false; }
  getBounds() { return {contains:() => true}; }
  remove() { this.removed = true; this.emit('error'); }
}
class MarkerFixture {
  setLngLat() { return this; }
  addTo() { return this; }
  remove() {}
}
const root=__dirname;
const ids=['date','use','scope','units','area','smallest','removedArea','removedUnits','unitCount','removals','smallestField','fees','note','result','zone','mapZone','map','history-panel','history-details','history-legend','history-retry','history-status','water-panel','water-kind','water-metadata-source','water-title','water-status','water-retry','water-details','water-legend','water-meta','water-source','water-disclaimer','water-overlaps','water-overlaps-empty','district-status','district-disclaimer','district-overlaps','district-retry','oakland-panel','district-panel','choices','place','coord','state','lng','lat','locate','clear','map-mode'];
const deferred=() => { let resolve; const promise=new Promise(r=>resolve=r); return {promise,resolve}; };
const asset = name => new Response(fs.readFileSync(path.join(root,name)),{status:200});
async function until(predicate) {
  const deadline=Date.now()+2500;
  while(!predicate()) {
    if(Date.now()>deadline) assert.fail('condition not reached');
    await new Promise(r=>setTimeout(r,5));
  }
}
function setup(t, {fetchOverride, mapFailure=false, defaultMode='oakland'}={}) {
  const globals = Object.fromEntries(['document','maplibregl','fetch'].map(k=>[k,global[k]]));
  const nodes=Object.fromEntries(ids.map(id=>[id,new Element()]));
  Object.assign(nodes['map-mode'],{value:defaultMode});
  Object.assign(nodes.use,{value:'multi'}); Object.assign(nodes.scope,{value:'new'});
  Object.assign(nodes.units,{value:'6'}); Object.assign(nodes.area,{value:'12000'});
  Object.assign(nodes.smallest,{value:'8000'}); Object.assign(nodes.lat,{value:'37.8002'});
  Object.assign(nodes.lng,{value:'-122.2714'});
  nodes['district-panel'].hidden=true; nodes['history-details'].hidden=true; nodes['history-legend'].hidden=true; nodes['water-panel'].hidden=true; nodes['water-details'].hidden=true; nodes['water-legend'].hidden=true;
  global.document={getElementById:id=>nodes[id],createElement:()=>new Element()};
  let map;
  global.maplibregl={Map:class extends MapFixture{constructor(){super(); if(mapFailure) throw Error('no webgl'); map=this;}},Marker:MarkerFixture,NavigationControl:class {}};
  const requests=[];
  global.fetch=(url,options)=>{
    requests.push({url,options});
    const override=fetchOverride?.(url,options);
    if(override!==undefined) return Promise.resolve(override);
    if(url.startsWith('/')) return Promise.resolve(asset(url.slice(1)));
    return Promise.resolve(new Response('unavailable',{status:503}));
  };
  const entry=require.resolve('./app.js');
  delete require.cache[entry]; require(entry);
  t.after(()=>{for(const [key,value] of Object.entries(globals)) { if(value===undefined) delete global[key]; else global[key]=value; } delete require.cache[entry];});
  const switchMode=value=>{nodes['map-mode'].value=value; nodes['map-mode'].fire('change');};
  return {nodes,map,requests,switchMode,districtRequests:()=>requests.filter(r=>r.url.startsWith('/rainbow-')),parcelRequests:()=>requests.filter(r=>r.url.startsWith('https://services.arcgis.com/'))};
}
const outline='reviewed-rainbow-district-boundary-outline';
test('district toggles share verification, never select an Oakland point, and clear stale labels',async t=>{
  const slow=deferred();
  const h=setup(t,{fetchOverride:url=>url.startsWith('/rainbow-')?slow.promise.then(()=>asset(url.slice(1))):undefined});
  const {nodes,map,switchMode}=h;
  map.emit('load'); switchMode('district');
  await until(()=>h.districtRequests().length===2);
  switchMode('oakland'); switchMode('district');
  map.emit('click',{lngLat:{lng:-122.2714,lat:37.8002}});
  nodes.locate.click(); nodes.lat.fire('input');
  assert.equal(h.parcelRequests().length,0);
  assert.equal(h.requests.filter(r=>r.url.includes('oakland-fee-zones')).length,0);
  assert.equal(nodes['mapZone'].hidden,true);
  slow.resolve(); await until(()=>nodes['district-overlaps'].children.length===5);
  assert.equal(h.districtRequests().length,2);
  assert.equal(map.getLayer(outline).layout.visibility,'visible');
  assert.match(nodes['district-status'].textContent,/jurisdiction boundary/);
  assert.equal(nodes['oakland-panel'].hidden,true);
  assert.ok(nodes['district-overlaps'].children.some(li=>/census-designated place \(not a municipality\)/.test(li.textContent)));
  assert.ok(nodes['district-overlaps'].children.some(li=>/Temecula.*edge contact/.test(li.textContent)));
  switchMode('oakland');
  assert.equal(nodes['oakland-panel'].hidden,false);
  assert.equal(nodes['district-panel'].hidden,true);
  assert.equal(map.getLayer(outline).layout.visibility,'none');
  assert.deepEqual(map.view.center,[-122.2714,37.8002]);
  assert.equal(nodes.zone.textContent,'Locate a project');
});
test('a verification failure leaves no district layer and exposes a working Retry',async t=>{
  let fail=true;
  const h=setup(t,{fetchOverride:url=>fail&&url.startsWith('/rainbow-')?new Response('failed',{status:503}):undefined});
  const {nodes,map,switchMode}=h;
  map.emit('load'); switchMode('district');
  await until(()=>nodes['district-retry'].hidden===false);
  assert.match(nodes['district-status'].textContent,/unavailable or unverified/);
  assert.equal(nodes['district-overlaps'].children.length,0);
  assert.equal(map.getLayer(outline),undefined);
  fail=false; nodes['district-retry'].click();
  await until(()=>nodes['district-overlaps'].children.length===5);
  assert.equal(nodes['district-retry'].hidden,true);
  assert.equal(map.getLayer(outline).layout.visibility,'visible');
});
test('a pending Oakland parcel result cannot appear in district mode even after cancellation',async t=>{
  const delayed=deferred();
  const h=setup(t,{fetchOverride:url=>url.startsWith('https://services.arcgis.com/')?delayed.promise:undefined});
  const {nodes,map,switchMode}=h;
  map.emit('load');
  const pending=nodes.locate.click();
  await until(()=>h.parcelRequests().length===1);
  switchMode('district');
  assert.equal(h.parcelRequests()[0].options.signal.aborted,true);
  delayed.resolve(new Response('{}',{status:200})); await pending;
  await until(()=>nodes['district-overlaps'].children.length===5);
  assert.equal(nodes.place.textContent,'No parcel selected');
  assert.equal(nodes.zone.textContent,'Locate a project');
  assert.deepEqual(map.getSource('selected').data.features,[]);
  assert.equal(nodes['mapZone'].hidden,true);
});
test('missing map shows accurate fallback in either mode and keeps the Oakland resolver usable',async t=>{
  const h=setup(t,{mapFailure:true});
  const {nodes,switchMode}=h;
  assert.match(nodes.map.textContent,/Enter coordinates/);
  switchMode('district');
  assert.match(nodes.map.textContent,/district panel for source verification and overlap status/);
  await until(()=>nodes['district-overlaps'].children.length===5);
  assert.match(nodes['district-status'].textContent,/source verified; map unavailable/);
  switchMode('oakland'); await nodes.locate.click();
  assert.match(nodes.zone.textContent,/Zone \d · point only/);
  assert.match(nodes.note.textContent,/Point estimate only/);
  assert.equal(h.parcelRequests().length,1);
});
test('failed layer operations tear down the stale map and do not disable the source panel',async t=>{
  const h=setup(t);
  const {nodes,map,switchMode}=h;
  map.emit('load'); switchMode('district');
  await until(()=>nodes['district-overlaps'].children.length===5);
  assert.equal(map.removed,false);
  assert.match(nodes['district-status'].textContent,/jurisdiction boundary/);
  map.failHide=true; switchMode('oakland');
  assert.equal(map.removed,true);
  assert.match(nodes.map.textContent,/Enter coordinates/);
  // A stale load event after remove must be ignored rather than creating a
  // duplicate source or painting the previous district.
  map.emit('load'); switchMode('district');
  await until(()=>nodes['district-overlaps'].children.length===5);
  assert.match(nodes['district-status'].textContent,/source verified; map unavailable/);
});
test('restored district selection and late map load agree with the verified panel',async t=>{
  const h=setup(t,{defaultMode:'district'});
  const {nodes,map}=h;
  assert.equal(nodes['oakland-panel'].hidden,true);
  await until(()=>nodes['district-overlaps'].children.length===5);
  assert.equal(map.getLayer(outline),undefined);
  map.emit('load');
  assert.equal(map.getLayer(outline).layout.visibility,'visible');
  assert.equal(h.parcelRequests().length,0);
});

test('district layer-add failure is safe and the verified data panel remains usable',async t=>{
  const h=setup(t);
  const {nodes,map,switchMode}=h;
  map.emit('load'); map.failDistrictLayer=true; switchMode('district');
  await until(()=>nodes['district-overlaps'].children.length===5);
  assert.equal(map.removed,true);
  assert.match(nodes['district-status'].textContent,/source verified; map unavailable/);
  assert.equal(map.getLayer(outline),undefined);
  switchMode('oakland'); await nodes.locate.click();
  assert.match(nodes.zone.textContent,/Zone \d · point only/);
});

test('historical Fallbrook is separately verified, never triggers parcel lookup, and clears both outlines on switching',async t=>{
 const h=setup(t); const {nodes,map,switchMode}=h; map.emit('load'); switchMode('fallbrook');
 await until(()=>map.getLayer('fallbrook-2019-sewer-outline')?.layout.visibility==='visible');
 assert.equal(map.getLayer('fallbrook-2019-district-outline').layout.visibility,'visible');
 assert.match(nodes['history-status'].textContent,/historical provider map/);
 assert.equal(nodes['oakland-panel'].hidden,true); assert.equal(nodes['district-panel'].hidden,true);
 map.emit('click',{lngLat:{lng:-117.25,lat:33.36}}); nodes.locate.click();
 assert.equal(h.parcelRequests().length,0);
 switchMode('district'); await until(()=>map.getLayer(outline)?.layout.visibility==='visible');
 for(const id of ['fallbrook-2019-sewer-outline','fallbrook-2019-district-outline'])assert.equal(map.getLayer(id).layout.visibility,'none');
 switchMode('fallbrook'); await until(()=>map.getLayer('fallbrook-2019-sewer-outline').layout.visibility==='visible');
 assert.equal(map.getLayer(outline).layout.visibility,'none');
 switchMode('oakland'); assert.equal(map.getLayer('fallbrook-2019-sewer-outline').layout.visibility,'none');
});
test('historical boundary mismatch fails closed and retries without touching Rainbow',async t=>{
 let fail=true; const h=setup(t,{fetchOverride:url=>fail&&url.includes('fallbrook-2019-sewer')?new Response('{}'):undefined});
 const {nodes,map,switchMode}=h; map.emit('load'); switchMode('fallbrook');
 await until(()=>nodes['history-retry'].hidden===false); assert.equal(map.getLayer('fallbrook-2019-district-outline'),undefined);assert(nodes['history-details'].hidden);assert(nodes['history-legend'].hidden);assert.match(nodes.map.attributes['aria-label'],/unavailable or unverified/);
 fail=false; nodes['history-retry'].click(); await until(()=>map.getLayer('fallbrook-2019-sewer-outline')?.layout.visibility==='visible');
 assert.equal(nodes['history-retry'].hidden,true); assert.equal(map.getLayer(outline),undefined);
});

test('historical map fallback describes source evidence, not an unavailable overlap table',async t=>{
 const {nodes,switchMode}=setup(t,{mapFailure:true});
 switchMode('fallbrook'); assert.match(nodes.map.textContent,/historical panel for source verification status/);
 await until(()=>nodes['history-status'].textContent.includes('source verified; map unavailable'));
 assert.equal(nodes['oakland-panel'].hidden,true);
});

// Delayed source proofs and render events from a previous mode must not
// announce or revive stale outlines or metadata.
test('rapid three-mode switches expose source details only after verification and legend only after rendered outlines',async t=>{
 const district=deferred(),history=deferred();const h=setup(t,{fetchOverride:url=>url.startsWith('/rainbow-')?district.promise.then(()=>asset(url.slice(1))):url.startsWith('/fallbrook-')?history.promise.then(()=>asset(url.slice(1))):undefined});const {nodes,map,switchMode}=h;map.emit('load');map.renderReady=false;
 switchMode('fallbrook');await until(()=>h.requests.filter(x=>x.url.startsWith('/fallbrook-')).length===2);assert(nodes['history-details'].hidden);assert(nodes['history-legend'].hidden);assert.match(nodes.map.attributes['aria-label'],/verification pending/);
 switchMode('district');await until(()=>h.districtRequests().length===2);switchMode('oakland');switchMode('fallbrook');district.resolve();await new Promise(r=>setTimeout(r,20));assert.equal(nodes['district-overlaps'].children.length,0);assert.match(nodes.map.attributes['aria-label'],/Fallbrook historical view/);history.resolve();await until(()=>!nodes['history-details'].hidden);assert(nodes['history-legend'].hidden);assert.match(nodes['history-status'].textContent,/rendering district outlines/);
 switchMode('district');await until(()=>nodes['district-overlaps'].children.length===5);assert(nodes['history-details'].hidden);assert(nodes['history-legend'].hidden);assert.match(nodes['district-status'].textContent,/rendering district outline/);map.renderReady=true;map.emit('render');assert.match(nodes['district-status'].textContent,/Reviewed district jurisdiction boundary/);assert.match(nodes.map.attributes['aria-label'],/Rainbow.*displayed/);assert(nodes['history-legend'].hidden);
 switchMode('fallbrook');await until(()=>!nodes['history-legend'].hidden);assert.match(nodes.map.attributes['aria-label'],/Fallbrook.*displayed/);assert.equal(map.getLayer(outline).layout.visibility,'none');assert.equal(h.parcelRequests().length,0);assert.equal(h.districtRequests().length,2);assert.equal(h.requests.filter(x=>x.url.startsWith('/fallbrook-')).length,2);
});
test('reviewed source errors abandon map and remove a rendered legend; basemap tile errors do not',async t=>{
 const h=setup(t);const {nodes,map,switchMode}=h;map.emit('load');switchMode('fallbrook');await until(()=>!nodes['history-legend'].hidden);map.emit('error',{sourceId:'openmaptiles',tile:{}});assert.equal(map.removed,false);assert(!nodes['history-legend'].hidden);
 map.emit('error',{sourceId:'fallbrook-2019-sewer'});assert.equal(map.removed,true);assert(nodes['history-legend'].hidden);assert(!nodes['history-details'].hidden);assert.match(nodes['history-status'].textContent,/source verified; map unavailable/);assert.match(nodes.map.attributes['aria-label'],/no Fallbrook outlines displayed/);
 map.emit('render');switchMode('district');await until(()=>nodes['district-overlaps'].children.length===5);assert.match(nodes['district-status'].textContent,/source verified; map unavailable/);assert.match(nodes.map.attributes['aria-label'],/no Rainbow outline displayed/);assert.equal(h.parcelRequests().length,0);
});

const waterIds=['water-otay-ca3710034','water-eastern-ca3310009','water-point-reyes-ca2110006'];
test('three water modes display only exact chosen source, typed places, and no Oakland parcel/fee lookup',async t=>{
 const h=setup(t),{nodes,map,switchMode}=h;map.emit('load');
 for(const id of waterIds){
  switchMode(id);await until(()=>!nodes['water-legend'].hidden);
  assert.equal(nodes['oakland-panel'].hidden,true);assert.equal(nodes['district-panel'].hidden,true);assert.equal(nodes['history-panel'].hidden,true);
  assert.equal(nodes['water-panel'].hidden,false);assert.match(nodes['water-meta'].textContent,/DDW system.*Water Service Area record/);
  assert.match(nodes['water-disclaimer'].textContent,/Selected verified drinking-water.*approximately 100% geometric overlap/);
  assert.match(nodes['water-source'].attributes.href,/waterboards\.ca\.gov/);
  assert.equal(map.getLayer(id+'-outline').layout.visibility,'visible');
  for(const previous of waterIds.filter(x=>x!==id)){if(map.getLayer(previous+'-outline'))assert.equal(map.getLayer(previous+'-outline').layout.visibility,'none');}
  map.emit('click',{lngLat:{lng:-117,lat:33}});nodes.locate.click();assert.equal(h.parcelRequests().length,0);
 }
 assert.equal(nodes['water-overlaps'].children.length,2);assert(nodes['water-overlaps'].children.every(li=>li.textContent.includes('not a municipality')));
 switchMode('district');await until(()=>map.getLayer(outline)?.layout.visibility==='visible');
 assert(nodes['water-panel'].hidden);assert(nodes['water-details'].hidden);assert(nodes['water-legend'].hidden);
 for(const id of waterIds)assert.equal(map.getLayer(id+'-outline').layout.visibility,'none');
 switchMode('fallbrook');await until(()=>!nodes['history-legend'].hidden);
 switchMode('oakland');assert(!nodes['oakland-panel'].hidden);assert(nodes['water-panel'].hidden);
 assert.equal(h.parcelRequests().length,0);
});
test('water verification and render races never expose stale details or legend after switching',async t=>{
 const slow=deferred();const h=setup(t,{fetchOverride:url=>url.includes(waterIds[0])?slow.promise.then(()=>asset(url.slice(1))):undefined});const {nodes,map,switchMode}=h;map.emit('load');map.renderReady=false;
 switchMode(waterIds[0]);await until(()=>h.requests.some(x=>x.url.includes(waterIds[0])));assert(nodes['water-details'].hidden);assert(nodes['water-legend'].hidden);
 switchMode(waterIds[1]);await until(()=>!nodes['water-details'].hidden);assert.match(nodes['water-title'].textContent,/Eastern/);assert(nodes['water-legend'].hidden);
 slow.resolve();await new Promise(r=>setTimeout(r,20));assert.match(nodes['water-title'].textContent,/Eastern/);assert.equal(map.getLayer(waterIds[0]+'-outline'),undefined);
 map.renderReady=true;map.emit('render');assert(!nodes['water-legend'].hidden);
 switchMode(waterIds[0]);await until(()=>!nodes['water-legend'].hidden);assert.match(nodes['water-title'].textContent,/Otay/);
 assert.equal(map.getLayer(waterIds[1]+'-outline').layout.visibility,'none');
 switchMode('oakland');assert(nodes['water-details'].hidden);assert(nodes['water-legend'].hidden);assert.equal(h.parcelRequests().length,0);
});
test('bad water source bytes fail visibly; explicit retry recovers, known source render error abandons map',async t=>{
 let fail=true;const h=setup(t,{fetchOverride:url=>fail&&url.includes(waterIds[2])?new Response('{}'):undefined});const {nodes,map,switchMode}=h;map.emit('load');
 switchMode(waterIds[2]);await until(()=>!nodes['water-retry'].hidden);assert(nodes['water-details'].hidden);assert(nodes['water-legend'].hidden);assert.match(nodes.map.attributes['aria-label'],/unverified/);assert.equal(map.getLayer(waterIds[2]+'-outline'),undefined);
 fail=false;nodes['water-retry'].click();await until(()=>!nodes['water-legend'].hidden);assert(nodes['water-status'].focused);
 map.emit('error',{sourceId:'openmaptiles',tile:{}});assert.equal(map.removed,false);assert(!nodes['water-legend'].hidden);
 map.emit('error',{sourceId:waterIds[2]});assert.equal(map.removed,true);assert(nodes['water-legend'].hidden);assert(!nodes['water-details'].hidden);assert.match(nodes['water-status'].textContent,/map unavailable/);assert.match(nodes.map.attributes['aria-label'],/no .*drinking-water outline displayed/);
 switchMode('oakland');assert(!nodes['oakland-panel'].hidden);assert.equal(h.parcelRequests().length,0);
});
test('water registration failure or unavailable map retains verified source only, never claims outline',async t=>{
 const h=setup(t);const {nodes,map,switchMode}=h;map.emit('load');map.failWaterLayer=true;switchMode(waterIds[0]);await until(()=>map.removed);
 assert(!nodes['water-details'].hidden);assert(nodes['water-legend'].hidden);assert.match(nodes['water-status'].textContent,/map unavailable/);assert.equal(h.parcelRequests().length,0);
});

test('regional retail source kind remains distinct through rapid DDW switch and stale source completion',async t=>{
  const retail='retail-mwdoc-moulton-niguel-oid38',ddw='water-otay-ca3710034',slow=deferred();
  const h=setup(t,{fetchOverride:url=>url===('/'+retail+'.geojson')?slow.promise.then(()=>asset(url.slice(1))):undefined});
  const {nodes,map,switchMode}=h;map.emit('load');switchMode(retail);
  assert.match(nodes['water-kind'].textContent,/MWDOC/);assert.match(nodes['water-status'].textContent,/Checking MWDOC-published/);assert.match(nodes['water-disclaimer'].textContent,/Not a DDW Verified/);assert(nodes['water-legend'].hidden);
  await until(()=>h.requests.some(r=>r.url===('/'+retail+'.geojson')));switchMode(ddw);
  await until(()=>!nodes['water-legend'].hidden);assert.match(nodes['water-kind'].textContent,/DRINKING WATER/);assert.match(nodes['water-meta'].textContent,/^DDW system/);assert.match(nodes['water-source'].textContent,/Exact state source query/);
  slow.resolve();await until(()=>h.requests.some(r=>r.url==='/retail-water-place-overlaps.json'));
  await new Promise(r=>setTimeout(r,30));assert.match(nodes['water-meta'].textContent,/^DDW system/);assert(!map.getLayer(retail+'-outline'));
  switchMode(retail);map.emit('click',{lngLat:{lng:-117.7,lat:33.5}});assert.equal(h.parcelRequests().length,0);
  await until(()=>!nodes['water-legend'].hidden);assert.match(nodes['water-meta'].textContent,/MWDOC-published regional retail water service-area snapshot/);assert.doesNotMatch(nodes['water-meta'].textContent,/DDW system/);assert.match(nodes['water-status'].textContent,/MWDOC-published.*displayed/);assert.equal(map.getLayoutProperty(ddw+'-outline','visibility'),'none');assert.equal(map.getLayoutProperty(retail+'-outline','visibility'),'visible');
  switchMode('oakland');assert(nodes['water-panel'].hidden);assert.equal(map.getLayoutProperty(retail+'-outline','visibility'),'none');assert.equal(h.parcelRequests().length,0);
});
test('regional retail digest failure stays unreviewed and explicit retry recovers correct source class',async t=>{
  const retail='retail-mwdoc-santa-margarita-oid34';let bad=true;
  const h=setup(t,{fetchOverride:url=>url===('/'+retail+'.geojson')&&bad?new Response('{}',{status:200}):undefined});
  const {nodes,map,switchMode}=h;map.emit('load');switchMode(retail);await until(()=>!nodes['water-retry'].hidden);
  assert.match(nodes['water-status'].textContent,/MWDOC.*unavailable or unreviewed/);assert(nodes['water-details'].hidden&&nodes['water-legend'].hidden);assert.equal(nodes['water-source'].attributes.href,'');assert(!map.getLayer(retail+'-outline'));
  bad=false;nodes['water-retry'].click();await until(()=>!nodes['water-legend'].hidden);assert.match(nodes['water-status'].textContent,/MWDOC-published.*displayed/);assert.match(nodes['water-meta'].textContent,/OID 34/);assert.equal(h.parcelRequests().length,0);
});
