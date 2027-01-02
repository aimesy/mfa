const {test}=require('node:test'), assert=require('node:assert/strict');
const {readFileSync}=require('node:fs'), {createHash}=require('node:crypto');
const {chicoPoint,chicoEstimate}=require('./app.js');
const registry=require('./city-estimates-lock.json');
const known={chico:[8,1987450],petaluma:[3,2910100],fresno:[4,756477],brentwood:[4,3007300],dixon:[5,3634461],brawley:[8,396264],'agoura-hills':[1,877200]};
for(const [mode,r] of Object.entries(registry).filter(([mode])=>mode!=='san-diego'))test(mode+' exact source / boundary / subtotal / eligibility',()=>{
 const sha=p=>createHash('sha256').update(readFileSync(__dirname+'/'+p)).digest('hex');
 assert.equal(sha(r.scenario_file),r.scenario_sha256);
 assert.equal(sha(r.geometry_file),r.geometry_sha256);
 const s=require('./'+r.scenario_file).cities[0], b=JSON.parse(readFileSync(__dirname+'/'+r.geometry_file));
 const point=(p,id=s.geoid)=>chicoPoint(b,...p,id);
 assert.equal(point(s.geometry.inside_lnglat),'inside');
 assert.equal(point(s.geometry.outside_lnglat),'outside');
 assert.equal(point(s.geometry.inside_lnglat,'0000000'),'unavailable');
 const coords=b.features[0].geometry, vertex=coords.type==='Polygon'?coords.coordinates[0][0]:coords.coordinates[0][0][0];
 assert.equal(point(vertex),'edge');
 const params={point:'inside',units:1,date:s.review_window_end,affirmed:true};
 assert.equal(chicoEstimate(s,params).total,known[mode][1]);
 assert.equal(chicoEstimate(s,params).components.length,known[mode][0]);
 assert.equal(chicoEstimate(s,{...params,units:2}).total,known[mode][1]*2);
 assert.equal(chicoEstimate(s,{...params,date:s.start_date}).total,known[mode][1]);
 for(const tweak of [{point:'edge'},{point:'outside'},{point:'unavailable'},{affirmed:false},{units:0},{units:1.5},{date:'2026-11-31'},{date:'2027-06-31'},{date:'2020-01-01'},{date:'2028-01-01'}])assert.equal(chicoEstimate(s,{...params,...tweak}),null);
 for(const row of s.components){assert.match(row.official_source_url,/^https:/);assert.ok(row.physical_pdf_page>0&&row.printed_row&&row.source_sha256.length===64);}
});

test('San Diego exactly 30 supported finite bands; hold two ambiguous endpoint rows',()=>{
 const r=registry['san-diego'],sha=p=>createHash('sha256').update(readFileSync(__dirname+'/'+p)).digest('hex');
 assert.equal(sha(r.scenario_file),r.scenario_sha256);assert.equal(sha(r.geometry_file),r.geometry_sha256);
 const s=require('./'+r.scenario_file).city,b=JSON.parse(readFileSync(__dirname+'/'+r.geometry_file));
 assert.equal(chicoPoint(b,...s.geometry.inside_lnglat,s.geoid),'inside');
 assert.equal(chicoPoint(b,...s.geometry.outside_lnglat,s.geoid),'outside');
 const g=b.features[0].geometry, vertex=g.type==='Polygon'?g.coordinates[0][0]:g.coordinates[0][0][0];
 assert.equal(chicoPoint(b,...vertex,s.geoid),'edge');
 assert.equal(s.bands.length,30);assert.equal(s.held_endpoint_rows.length,2);
 const base={point:'inside',units:1,date:'2027-01-02',affirmed:true};
 for(let i=0;i<s.bands.length;i++){
  const band=s.bands[i], min=1001+i*50,max=1050+i*50;
  assert.equal(band.min_unit_sf,min);assert.equal(band.max_unit_sf,max);
  assert.deepEqual(band.components.map(r=>r.name),['Park DIF','Library DIF','Mobility DIF']);
  for(const unitSF of [min,max,Math.floor((min+max)/2)]){
   const e=chicoEstimate(s,{...base,unitSF});assert.equal(e.total,band.subtotal_cents_per_unit);assert.deepEqual(e.band,{min,max});
  }
 }
 assert.equal(chicoEstimate(s,{...base,unitSF:2000}).total,2967900);
 assert.equal(chicoEstimate(s,{...base,unitSF:2001}).total,2998000);
 for(const unitSF of [0,999,1000,1000.9,1001.1,2500.1,2501,3000,NaN,undefined,'2000'])assert.equal(chicoEstimate(s,{...base,unitSF}),null);
 for(const tweak of [{point:'edge'},{point:'unavailable'},{point:'outside'},{affirmed:false},{units:2},{units:0},{date:'2026-06-30'},{date:'2027-07-01'},{date:'2026-11-31'}])assert.equal(chicoEstimate(s,{...base,unitSF:2000,...tweak}),null);
});
