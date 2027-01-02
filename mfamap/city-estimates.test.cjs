const {test}=require('node:test'), assert=require('node:assert/strict');
const {readFileSync}=require('node:fs'), {createHash}=require('node:crypto');
const {chicoPoint,chicoEstimate}=require('./app.js');
const registry=require('./city-estimates-lock.json');
const known={chico:[8,1987450],petaluma:[3,2910100],brentwood:[4,3007300],dixon:[5,3634461],brawley:[8,396264],'agoura-hills':[1,877200]};
for(const [mode,r] of Object.entries(registry))test(mode+' exact source / boundary / subtotal / eligibility',()=>{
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
