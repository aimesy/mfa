const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs');
const {chicoEstimate}=require('./app.js');
const raw=fs.readFileSync(__dirname+'/published-fire-options.json');
const options=JSON.parse(raw);
const sd={...require('./san-diego-bands.json').city,fire_options:options};
const base={point:'inside',units:1,date:'2027-01-02',affirmed:true};
test('exact current San Diego fire options 30 finite bands match printed alternatives and preserve 3 components',()=>{
 assert.equal(crypto.createHash('sha256').update(raw).digest('hex'),'04b18a1f606a6e5e1315d9e672391637ec29f5bf4eeaaedc67567e51b97f7154');
 assert.equal(options.bands.length,30);
 for(const band of sd.bands){
  for(const unitSF of [band.min_unit_sf,band.max_unit_sf]){
   const e=chicoEstimate(sd,{...base,unitSF});
   assert.equal(e.total,band.subtotal_cents_per_unit);
   assert.equal(e.components.length,3);
   assert.deepEqual(e.fireOptions.alternatives.map(x=>x.current_rate_cents_per_dwelling_unit),band.excluded_fire_alternatives_cents);
   assert.deepEqual(e.fireOptions.alternatives.map(x=>x.conditional_selected_four_subtotal_cents),band.excluded_fire_alternatives_cents.map(x=>x+e.total));
   assert.equal(e.fireOptions.other_three_partial_cents,e.total);
  }
 }
 const a=chicoEstimate(sd,{...base,unitSF:2000}),b=chicoEstimate(sd,{...base,unitSF:2001});
 assert.equal(a.total,2967900);assert.equal(b.total,2998000);
 assert.deepEqual(a.fireOptions.alternatives.map(x=>x.conditional_selected_four_subtotal_cents),[3092500,3131500]);
 assert.deepEqual(b.fireOptions.alternatives.map(x=>x.conditional_selected_four_subtotal_cents),[3123900,3163300]);
 for(const x of [{unitSF:1000},{unitSF:2501},{unitSF:2000.5},{unitSF:undefined},{date:'2027-07-01'},{affirmed:false},{point:'edge'},{units:2}])assert.equal(chicoEstimate(sd,{...base,unitSF:2000,...x}),null);
 const fresno=require('./fresno-scenario.json').cities[0];
 assert.equal(chicoEstimate(fresno,base).fireOptions,null);
});
