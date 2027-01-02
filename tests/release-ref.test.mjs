import assert from "node:assert/strict";
import {resolveImmutableReleaseRef,markRefTransportFailure,RefTransportFailure} from "../lib/release-ref.js";
const SHA="27962ca19d289500b893f6df663bf7f1f8c2b22f";
const ok=()=>new Response(SHA+"\n",{status:200});
const timedOut=()=>markRefTransportFailure(new DOMException("Timed out","AbortError"));
const network=()=>markRefTransportFailure(new TypeError("Failed to fetch"));
async function attempt(sequence){
 const calls=[];
 const result=resolveImmutableReleaseRef(async timeout=>{
  calls.push(timeout);
  const item=sequence.shift();
  if(item instanceof Error)throw item;
  assert(item,"Unexpected third ref request");return item;
 });
 return {calls,result};
}
let t=await attempt([ok()]);assert.equal(await t.result,SHA);assert.deepEqual(t.calls,[6000]);
for(const err of [timedOut(),network()]){
 assert(err instanceof RefTransportFailure);
 t=await attempt([err,ok()]);assert.equal(await t.result,SHA);assert.deepEqual(t.calls,[6000,12000]);
}
t=await attempt([timedOut(),network()]);await assert.rejects(t.result,/immutable release after two attempts/);assert.deepEqual(t.calls,[6000,12000]);
// genuine transient upstream response and direct CDN/edge failures.
for(const response of [
 new Response("GitHub did not answer",{status:502}),
 new Response("GitHub answered 503 for main",{status:502}),
 new Response("upstream unavailable",{status:504}),
 new Response("origin timed out",{status:524})
]){
 t=await attempt([response,ok()]);assert.equal(await t.result,SHA);assert.deepEqual(t.calls,[6000,12000]);
}
t=await attempt([new Response("GitHub answered 503 for main",{status:502}),new Response("GitHub did not answer",{status:502})]);await assert.rejects(t.result,/HTTP 502/);assert.deepEqual(t.calls,[6000,12000]);
// Never retry explicit refusals or wrapped permanent upstream errors.
for(const status of [401,403,404,429]){
 t=await attempt([new Response("denied",{status}),ok()]);await assert.rejects(t.result,new RegExp("HTTP "+status));assert.deepEqual(t.calls,[6000]);
}
for(const status of [200,401,403,404,429]){
 t=await attempt([new Response("GitHub answered "+status+" for main",{status:502}),ok()]);
 await assert.rejects(t.result,new RegExp("upstream HTTP "+status));assert.deepEqual(t.calls,[6000]);
}
t=await attempt([new Response("Sessions are not configured",{status:503}),ok()]);await assert.rejects(t.result,/HTTP 503/);assert.deepEqual(t.calls,[6000]);
t=await attempt([new Response("main",{status:200}),ok()]);await assert.rejects(t.result,/invalid commit/);assert.deepEqual(t.calls,[6000]);
// A check failure, authorization refusal or unrelated exception was not
// marked as direct transport by the app. Do not retry even a TypeError.
for(const err of [new Error("Human check failed"),new TypeError("Session network failure"),new Error("File limit exceeded")]){
 t=await attempt([err,ok()]);await assert.rejects(t.result,e=>e===err);assert.deepEqual(t.calls,[6000]);
}
console.log("Immutable release ref: bounded transport/5xx retry, terminal refusals and invalid ref, no mutable fallback passed.");
