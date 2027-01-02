const {test}=require('node:test'), assert=require('node:assert/strict');
const {chicoPoint,chicoEstimate}=require('./app.js');
const {cities:[scenario]}=require('./chico-scenario.json');
const geo=require('node:fs').readFileSync(__dirname+'/0613014.geojson','utf8'), boundary=JSON.parse(geo);
test('Chico exact inside, outside and boundary withholds estimate',()=>{
 assert.equal(chicoPoint(boundary,...scenario.geometry.inside_lnglat),'inside');
 assert.equal(chicoPoint(boundary,...scenario.geometry.outside_lnglat),'outside');
 const vertex=boundary.features[0].geometry.coordinates[0][0][0]; assert.equal(chicoPoint(boundary,...vertex),'edge');
 assert.equal(chicoPoint(boundary,NaN,39.7),'outside');
});
test('Chico scoped FY component subtotal, eligibility, date, unit guards',()=>{
 const params={point:'inside',units:1,date:'2027-01-02',affirmed:true};
 assert.equal(chicoEstimate(scenario,params).total,1987450);
 assert.equal(chicoEstimate(scenario,params).components.length,8);
 assert.equal(chicoEstimate(scenario,{...params,units:2}).total,3974900);
 for(const tweak of [{point:'edge'},{point:'outside'},{affirmed:false},{units:0},{units:1.5},{date:'2026-07-05'},{date:'2027-07-01'}]) assert.equal(chicoEstimate(scenario,{...params,...tweak}),null);
});

test('Petaluma source scope and partial estimate',()=>{
 const {cities:[s]}=require('./petaluma-scenario.json');
 const b=JSON.parse(require('node:fs').readFileSync(__dirname+'/0656784.geojson','utf8'));
 assert.equal(chicoPoint(b,...s.geometry.inside_lnglat,s.geoid),'inside');
 assert.equal(chicoPoint(b,...s.geometry.outside_lnglat,s.geoid),'outside');
 assert.equal(chicoPoint(b,...s.geometry.inside_lnglat,'0613014'),'unavailable');
 const params={point:'inside',units:1,date:'2027-01-02',affirmed:true};
 assert.equal(chicoEstimate(s,params).total,2910100);
 assert.equal(chicoEstimate(s,params).components.length,3);
 assert.equal(chicoEstimate(s,{...params,units:2}).total,5820200);
 assert.equal(chicoEstimate(s,{...params,affirmed:false}),null);
});
