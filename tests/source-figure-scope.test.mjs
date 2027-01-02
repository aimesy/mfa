import assert from "node:assert/strict";
import {existsSync,readFileSync} from "node:fs";
import {parseCsvObjects} from "../lib/csv.js";
import {buildModel,sourceMatchingFigures} from "../lib/model.js";
import {applySharedScope,captureSharedScope,unsupportedSharedScope} from "../lib/shared-scope.js";
const a={_primary:true},b={_primary:true},c={_primary:false};
const source={_docKey:"source",covers_fiscal_year:"2024-25"};
const synthetic={figuresBySource:new Map([["source",new Set([
 {id:"a",primary:a,rows:[a],cat:"parks/",landUse:"residential/unspecified",fy:"2022-23"},
 {id:"b",primary:b,rows:[b],cat:"transport/",landUse:"nonresidential/commercial",fy:"2023-24"},
 {id:"invalid",primary:c,rows:[c],cat:"transport/",landUse:"residential/unspecified",fy:"2022-23"}
])]])};
assert.deepEqual(sourceMatchingFigures(synthetic,source,{cat:"parks",scope:"residential",fy:"2022-23"}).map(f=>f.id),["a"]);
assert.equal(sourceMatchingFigures(synthetic,source,{cat:"transport",scope:"residential"}).length,0);
assert.equal(sourceMatchingFigures(synthetic,source,{cat:"parks",scope:"residential",fy:"2023-24"}).length,0);
assert.equal(sourceMatchingFigures(synthetic,{_docKey:"unindexed"},{scope:"unknown"}).length,0);
const state={filters:{cat:"parks",scope:"residential",fy:"2021-22"},sfy:"2022-23"};
const shared=captureSharedScope("figures",state,{});
applySharedScope("sources",state,shared);
assert.equal(state.sfigurefy,"2021-22");
assert.equal(state.sscope,"residential");
assert.equal(state.scat,"parks");
assert.equal(state.sfy,"2022-23");
assert.deepEqual(unsupportedSharedScope("sources",shared),[]);
assert.deepEqual(unsupportedSharedScope("coverage",shared).map(x=>x[0]),["fy","category","scope"]);
assert.deepEqual(captureSharedScope("sources",state,shared),shared);
const D=process.env.MFA_DATA_ROOT;
if(D&&existsSync(D+"/sources/index.csv")){
 const model=buildModel(parseCsvObjects(readFileSync(D+"/data/reported-fee-collections.csv","utf8")).rows,parseCsvObjects(readFileSync(D+"/sources/index.csv","utf8")).rows);
 const doc=id=>model.sources.find(s=>s.source_id===id);
 const anderson=doc("anderson-annual-2022-23-e09ab55d60fc");
 assert.ok(anderson);
 assert.equal(anderson.covers_fiscal_year,"2022-23");
 assert.equal(anderson._figures,7);
 const actual=sourceMatchingFigures(model,anderson,{cat:"parks",scope:"residential",fy:"2021-22"});
 assert.deepEqual(actual.map(f=>f.id),["anderson-fund110-2021-22-fees"]);
 assert.equal(sourceMatchingFigures(model,anderson,{cat:"parks",scope:"residential",fy:"2022-23"}).length,0);
 assert.equal(sourceMatchingFigures(model,anderson,{cat:"safety",scope:"residential"}).length,0);
 assert.equal(sourceMatchingFigures(model,anderson,{cat:"safety"}).length,1);
 const amador=doc("amador-county-082a9181e878bc93");
 assert.equal(sourceMatchingFigures(model,amador,{cat:"safety"}).length,1);
 assert.equal(sourceMatchingFigures(model,amador,{scope:"nonresidential"}).length,2);
 assert.equal(sourceMatchingFigures(model,amador,{cat:"safety",scope:"nonresidential",fy:"2023-24"}).length,0);
 const unindexed=model.sources.find(s=>s._figures===0);
 assert.ok(unindexed);assert.equal(sourceMatchingFigures(model,unindexed,{scope:"unknown"}).length,0);
 console.log(JSON.stringify({release:D,documents:model.sources.length,figures:model.figures.length,anderson:anderson.source_id,publicationCovers:anderson.covers_fiscal_year,totalLinked:anderson._figures,matched:actual[0].id,amadorFalseCrossMatchExcluded:true}));
}
console.log("Source figure scope exact-conjunction and publication-period tests passed.");
