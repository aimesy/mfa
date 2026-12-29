'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'), crypto=require('node:crypto');
const api=require('./app.js');
const raw=fs.readFileSync(require('node:path').join(__dirname,'oakland-fee-zones.geojson'));
const real=JSON.parse(raw);
const position=(x,y)=>[-122.25+x/285000,37.8+y/360000];
const ring=(x1,y1,x2,y2)=>[[x1,y1],[x2,y1],[x2,y2],[x1,y2],[x1,y1]].map(p=>position(...p));
const geometry=(...rings)=>({type:'Polygon',coordinates:rings});
const multi=(...polys)=>({type:'MultiPolygon',coordinates:polys.map(poly=>poly.coordinates)});
const feature=(g,name='')=>({type:'Feature',geometry:g,properties:{NAME:name}});
const collection=(...features)=>({type:'FeatureCollection',features});
const index=api.zoneIndex(collection(
  feature(geometry(ring(0,0,1000,1000),ring(400,300,600,700)),'Fee Zone 1'),
  feature(geometry(ring(1000,0,2200,1000)),'Fee Zone 2'),
  feature(geometry(ring(2150,0,3000,1000)),'Fee Zone 3')
));
function result(g,x=100,y=100){
 const pt=position(x,y),z=api.pointZone(index,pt).zone;
 assert.ok(z);
 return api.parcelZone(index,pt,z,collection(feature(g))).kind;
}
test('official city names, integrity, interior and unassigned locations',()=>{
 assert.equal(crypto.createHash('sha256').update(raw).digest('hex'),api.ZONE_SHA256);
 const idx=api.zoneIndex({...real,features:[...real.features].reverse()});
 assert.equal(api.pointZone(idx,[-122.2714,37.8002]).zone,'1');
 assert.equal(api.pointZone(idx,[-122.31007824,37.82266694]).zone,'2');
 assert.equal(api.pointZone(idx,[-122.22458013,37.71893411]).zone,'3');
 assert.equal(api.pointZone(idx,[-122.229,37.824]).kind,'outside');
 assert.throws(()=>api.zoneIndex({...real,exceededTransferLimit:true}));
 assert.throws(()=>api.zoneIndex({...real,features:real.features.slice(1)}));
 assert.throws(()=>api.zoneIndex({...real,features:real.features.map(()=>real.features[0])}));
});
test('boundary buffer, real polygon holes, overlaps and gaps',()=>{
 for(const [x,y,kind] of [[500,500,'outside'],[400,350,'edge'],[970,100,'edge'],
   [1000,600,'edge'],[1049,900,'edge'],[1051,900,'point'],[2160,500,'overlap'],[4000,100,'outside']])
   assert.equal(api.pointZone(index,position(x,y)).kind,kind);
});
test('whole parcel and multiple parts in one zone',()=>{
 const base=geometry(ring(70,70,260,260));
 assert.equal(result(base),'parcel');
 assert.equal(result(multi(base,geometry(ring(100,400,250,480)))),'parcel');
 assert.equal(result(multi(base,geometry(ring(1200,400,1400,480)))),'split');
 assert.equal(result(geometry(ring(70,70,930,930),ring(300,220,710,800))),'parcel');
});
test('a hole, edge or sliver can defeat a centroid or vertex check',()=>{
 assert.equal(result(geometry(ring(70,70,930,930))),'split');
 assert.equal(result(geometry(ring(85,420,895,550)),100,450),'split');
 assert.equal(result(geometry(ring(85,420,351,550)),100,450),'split');
 assert.equal(result(geometry(ring(70,70,1000,220))),'split');
 assert.equal(result(geometry(ring(70,70,1600,220))),'split');
 assert.equal(result(geometry(ring(75,80,350,230),ring(90,90,120,120))),'mismatch');
});
test('edge clicks, off-parcel clicks and invalid shapes are not whole-parcel matches',()=>{
 assert.equal(result(geometry(ring(100,90,150,170))),'parcelEdge');
 assert.equal(result(geometry(ring(200,80,250,170))),'mismatch');
 for(const g of [geometry(),geometry([]),geometry(ring(70,70,200,200).slice(1)),
  geometry(ring(70,70,200,200),ring(160,160,220,220)),
  geometry(ring(70,70,200,200),ring(260,260,320,320)),
  geometry([[70,70],[200,200],[80,180],[210,100],[70,70]].map(p=>position(...p))),
  multi(geometry(ring(70,70,200,200)),geometry(ring(90,90,110,110))),
  {type:'Point',coordinates:position(100,100)}])assert.equal(result(g),'invalid');
});
test('partial, duplicate and absent city results are distinguished',()=>{
 const from=d=>api.parcelZone(index,position(100,100),'1',d).kind;
 const f=feature(geometry(ring(70,70,200,200)));
 assert.equal(from(null),'unavailable');assert.equal(from(collection()),'missing');
 assert.equal(from(collection(f,f)),'multiple');
 assert.equal(from({...collection(f),exceededTransferLimit:true}),'incomplete');
 assert.equal(from({...collection(f),properties:{exceededTransferLimit:true}}),'incomplete');
 assert.equal(from(collection(...Array(8).fill(f))),'incomplete');
});
const query=(zone='1',overrides={})=>api.estimate(zone,{
 use:'multi',units:6,area:12000,smallest:8000,scope:'new',date:'2026-12-23',...overrides
});
test('all 27 printed rates, three gross area bases, and FY range',()=>{
 const rates={multi:[[1.90,1.14,37.35],[1.14,1.14,30.14],[.38,1.14,0]],
 town:[[2.28,.76,15.47],[1.52,.76,11.33],[.76,.76,0]],
 single:[[3.04,.76,13.07],[2.28,.76,9.38],[.76,.76,0]]};
 for(const [use,rows] of Object.entries(rates))rows.forEach((row,i)=>{
  for(const date of ['2026-07-01','2027-06-30']){
   const r=query(String(i+1),{use,date,units:use==='multi'?6:1,area:12000});
   assert.deepEqual(r.prices,row.map(x=>Math.round(x*100)));
   const h=use==='multi'?4000:12000;
   assert.equal(r.total,Math.round(((row[0]+row[1])*12000+row[2]*h)*100));
  }
 });
});
test('six equal homes of 2,000 square feet each',()=>{
 assert.equal(query('1').total,18588000);assert.equal(query('2').total,14792000);assert.equal(query('3').total,1824000);
 assert.deepEqual(query('1').areas,[12000,12000,4000]);assert.deepEqual(query('1').fees,[2280000,1368000,14940000]);
 assert.deepEqual(query('2').fees,[1368000,1368000,12056000]);assert.deepEqual(query('3').fees,[456000,1368000,0]);
 assert.equal(query('3',{smallest:null}).total,1824000);
});
test('unequal units and horizontal townhomes deduct actual four smallest once',()=>{
 const sizes=[1001,1100,1450,1239,2400,1800,2500];
 const area=sizes.reduce((a,b)=>a+b,0),smallest=sizes.sort((a,b)=>a-b).slice(0,4).reduce((a,b)=>a+b,0);
 assert.equal(smallest,4790);assert.equal(area,11490);
 const opts={units:sizes.length,area,smallest};
 assert.deepEqual(query('1',opts).fees,[11490*190,11490*114,6700*3735]);
 assert.deepEqual(query('2',{...opts,use:'town'}).fees,[11490*152,11490*76,6700*1133]);
});
test('one detached or attached home on its own lot, 1750 is inclusive and no partial deduction above it',()=>{
 for(const [use,rates]of [['single',[304,76,1307]],['town',[228,76,1547]]]){
  const r=area=>query('1',{use,units:1,area});
  assert.deepEqual(r(1750).fees,[1750*rates[0],1750*rates[1],0]);assert.match(r(1750).reason,/Small home/);
  assert.deepEqual(r(1751).fees,rates.map(a=>a*1751));
  assert.deepEqual(r(1000).fees,[1000*rates[0],1000*rates[1],0]);
 }
});
test('2–4 homes on a parcel retain full capital/transportation at correct class rates',()=>{
 for(const units of [2,3,4]){
  const opt={units,area:6000};
  assert.deepEqual(query('1',opt).fees,[1140000,684000,0]);
  assert.deepEqual(query('2',opt).fees,[684000,684000,0]);
  assert.deepEqual(query('3',opt).fees,[228000,684000,0]);
  assert.deepEqual(query('1',{...opt,use:'town'}).fees,[1368000,456000,0]);
  assert.deepEqual(query('2',{...opt,use:'town'}).fees,[912000,456000,0]);
  assert.deepEqual(query('3',{...opt,use:'town'}).fees,[456000,456000,0]);
 }
});
test('no invented total on a missing, fractional or impossible four-home input',()=>{
 for(const smallest of [null,undefined,NaN,0,1,2,3,-1,0.25,8001,10000,12001]){
  const r=query('1',{smallest});
  assert.equal(r.total,undefined);assert.deepEqual(r.fees,[2280000,1368000,null]);
 }
 assert.deepEqual(query('1',{smallest:8000}).areas,[12000,12000,4000]);
 assert.equal(query('1',{units:5,smallest:9601}).total,undefined);
 assert.deepEqual(query('1',{units:5,smallest:9600}).areas,[12000,12000,2400]);
});
test('qualifying removal offsets gross square feet once, without reducing the four-home test denominator',()=>{
 const opt={scope:'removed',removedUnits:1,removedArea:1000};
 const r=query('1',opt);
 assert.deepEqual(r.areas,[11000,11000,3000]);assert.deepEqual(r.fees,[2090000,1254000,11205000]);
 assert.deepEqual(query('1',{...opt,units:3}).fees,[2090000,1254000,0]);
 for(const overrides of [{removedUnits:6},{removedUnits:7},{removedUnits:0},{removedUnits:2,removedArea:1},{removedArea:null},{removedArea:12000},{removedArea:4001}]){
  assert.equal(query('1',{...opt,...overrides}).total,undefined);
 }
 assert.deepEqual(query('1',{...opt,scope:'new'}).areas,[12000,12000,4000]);
});
test('eligibility, count, data types, date rollover and nearby disallowed dates',()=>{
 for(const scope of ['pud','other','',null]){
  assert.equal(query('1',{scope,units:3}).total,undefined);
  assert.equal(query('2',{scope,units:1,use:'single',area:1000}).total,undefined);
 }
 for(const area of [0,-1,0.5,1e7,NaN,Infinity])assert.equal(query('1',{area}).total,undefined);
 for(const units of [1,0,-1,2.2,1e7,NaN,Infinity])assert.equal(query('1',{units}).total,undefined);
 assert.equal(query('1',{units:2,use:'single'}).total,undefined);
 for (const date of ['2026-06-30','2027-02-29','2027-07-01','2026-14-01',''])assert.equal(query('1',{date}).total,undefined);
 assert.equal(query('0').total,undefined);assert.equal(query('1',{use:'constructor'}).total,undefined);
 assert.equal(api.oaklandDate(new Date('2026-07-01T06:59:59Z')),'2026-06-30');
 assert.equal(api.oaklandDate(new Date('2026-07-01T07:00:00Z')),'2026-07-01');
 assert.equal(api.oaklandDate(new Date('2026-12-23T07:59:59Z')),'2026-12-22');
});
