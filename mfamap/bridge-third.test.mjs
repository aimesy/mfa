import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {buildThirdBridgeCities} from "./bridge-cities.mjs";
const require=createRequire(import.meta.url),{chicoPoint,chicoEstimate}=require("./app.js");
const read=x=>readFileSync(new URL(x,import.meta.url)),raw=read("bridge-third-scenarios.json"),index=JSON.parse(read("municipal-context-lock.json"));
const cities=buildThirdBridgeCities(raw,index,f=>read("municipal-assets/"+f)), expected={chowchilla:[7,1223200],soledad:[4,2344800],emeryville:[2,831100],dublin:[1,33900],"half-moon-bay":[2,911100]};
assert.deepEqual(Object.keys(cities).sort(),Object.keys(expected).sort());
for(const [key,{scenario:s,boundary:b}] of Object.entries(cities))test(key+" rate and date guard; reviewed lower boundary is not legal start",()=>{
 const g=b.features[0].geometry,vertex=g.type==="Polygon"?g.coordinates[0][0]:g.coordinates[0][0][0];
 assert.equal(chicoPoint(b,...s.geometry.inside_lnglat,s.geoid),"inside");
 assert.equal(chicoPoint(b,...s.geometry.outside_lnglat,s.geoid),"outside");
 assert.equal(chicoPoint(b,...vertex,s.geoid),"edge");
 assert.equal(chicoPoint(b,...s.geometry.inside_lnglat,"0000000"),"unavailable");
 const q={point:"inside",units:1,date:s.review_window_end,affirmed:true,densityAffirmed:true};
 assert.equal(chicoEstimate(s,q).total,expected[key][1]);assert.equal(chicoEstimate(s,q).components.length,expected[key][0]);
 assert.equal(chicoEstimate(s,{...q,units:2}).total,2*expected[key][1]);
 assert.equal(chicoEstimate(s,{...q,date:s.start_date}).total,expected[key][1]);
 const delta=(date,days)=>new Date(new Date(date+"T00:00:00Z").getTime()+days*86400000).toISOString().slice(0,10);
 for(const t of [{point:"edge"},{point:"outside"},{affirmed:false},{units:0},{units:1.5},{date:delta(s.start_date,-1)},{date:delta(s.review_window_end,1)}])assert.equal(chicoEstimate(s,{...q,...t}),null);
 if(["chowchilla","soledad"].includes(key)){assert.equal(s.start_date,"2027-01-02");assert.match(s.end_note,/not a legal effective start/);}
 if(key==="soledad"){assert.equal(s.components.filter(r=>r.name==="Public Safety").length,1);assert.equal(s.components.length,4);assert.match(s.not_included,/administration/);}
 if(key==="dublin"){assert.match(s.not_included,/No Alameda County Fire/);assert.equal(s.components.length,1);}
 assert.equal(chicoEstimate(s,{...q,densityAffirmed:false}).total,expected[key][1]);
});
