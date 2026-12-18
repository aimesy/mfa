import assert from "node:assert/strict";
import {captureSharedScope, applySharedScope, unsupportedSharedScope, decodeSharedScope, putSharedScope} from "../lib/shared-scope.js";

const types=["city","county","city_and_county","joint_powers_authority","unified_school_district"];
const state={sc:{entity:"municipal:city",agencies:"City of A",county:"Alpha",category:"parks",fy:"2024-25",scope:"residential"},
  permits:{},filters:{},ccls:"",ctype:""};
let carry=captureSharedScope("schedules",state,{}, {types});
applySharedScope("figures",state,carry,{types});
assert.deepEqual(state.filters,{entity:"City of A",type:"city",county:"Alpha",fy:"2024-25",cat:"parks",scope:"residential"});
carry=captureSharedScope("figures",state,carry,{types});
assert.equal(carry.type,"municipal:city");
applySharedScope("permits",state,carry,{types});
assert.deepEqual(state.permits,{type:"city",county:"Alpha",fy:"2024-25"});
assert.deepEqual(unsupportedSharedScope("permits",carry).map(x=>x[0]),["jurisdiction","category","scope"]);
carry=captureSharedScope("permits",state,carry,{types});
assert.equal(carry.scope,"residential");
applySharedScope("coverage",state,{...carry,type:"special|municipal:city"},{types});
assert.equal(state.ccls,"special");
assert.equal(state.ctype,"municipal:city");
applySharedScope("entities",state,{type:"municipal"},{types});
assert.equal(state.etype,"city|county|city_and_county");
assert.equal(captureSharedScope("entities",state,{type:"municipal"},{types}).type,"municipal");
const url=new URLSearchParams();putSharedScope(carry,(name,v)=>url.set(name,v));
assert.deepEqual(decodeSharedScope(url),carry);
url.set("shared_fy","2024-25|any-not-year");
assert.equal(decodeSharedScope(url).fy,"2024-25");
console.log("Shared MFA scope transition checks passed.");
