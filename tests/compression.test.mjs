import assert from "node:assert/strict";
import {handleGateway, selectCsvEncoding} from "../worker/release.js";
const ref="0123456789abcdef0123456789abcdef01234567";
const URL0="https://mfa-data.amyc.us/"+ref+"/data/fee-schedules.csv";
const env={ALLOWED_ORIGINS:"https://mfa.amyc.us",FILE_LIMITER:{limit:async()=>({success:true})},SLICE_LIMITER:{limit:async()=>({success:true})}};
for(const [header,expected] of [["gzip","gzip"],["br, gzip","gzip"],["gzip;q=0","identity"],["gzip;q=0,*;q=1","identity"],["*;q=0","identity-disabled"],["gzip;q=0,identity;q=0","identity-disabled"],["identity;q=1,gzip;q=0.5","identity"],["gzip;q=bogus","identity"],["gzip,gzip;q=0","identity"],["","identity"]]){
 const req={headers:new Headers({"Accept-Encoding":header})};
 assert.equal(selectCsvEncoding(req),expected==="identity-disabled"?null:expected,header);
}
assert.equal(selectCsvEncoding({cf:{clientAcceptEncoding:"gzip;q=0"},headers:new Headers({"Accept-Encoding":"br,gzip"})}),"identity");
assert.equal(selectCsvEncoding({cf:{clientAcceptEncoding:""},headers:new Headers({"Accept-Encoding":"br,gzip"})}),"identity");
async function test({coding="gzip",method="GET",range,status=200,upstream={},path=URL0,origin="https://mfa.amyc.us"}={}){
 const headers={Origin:origin,"Accept-Encoding":coding}; if(range)headers.Range=range;
 const sent=[];
 const out=await handleGateway(new Request(path,{method,headers}),env,{release:async req=>{
  sent.push(req);
  return new Response(method==="HEAD"||status===304?null:"hello",{status,headers:{"Content-Type":"text/csv; charset=utf-8","Content-Length":"5","Accept-Ranges":"bytes",ETag:'"xyz"',"Cache-Control":"public, immutable",...upstream}});
 },log:()=>{}});
 return {out,sent};
}
let {out,sent}=await test();
assert.equal(out.status,200); assert.equal(out.headers.get("Content-Encoding"),"gzip"); assert.equal(out.headers.get("Content-Length"),null); assert.equal(out.headers.get("ETag"),'W/"xyz"'); assert.equal(out.headers.get("Accept-Ranges"),"none"); assert.match(out.headers.get("Vary"),/Origin, Accept-Encoding/i); assert.equal(await out.text(),"hello"); assert.equal(sent[0].headers.get("Accept-Encoding"),null);
({out}=await test({coding:"gzip;q=0"})); assert.equal(out.headers.get("Content-Encoding"),null); assert.equal(out.headers.get("Content-Length"),"5");assert.equal(out.headers.get("ETag"),'"xyz"');
({out}=await test({method:"HEAD"})); assert.equal(out.headers.get("Content-Encoding"),"gzip");assert.equal(out.body,null);
({out}=await test({range:"bytes=0-4",status:206,upstream:{"Content-Range":"bytes 0-4/20"}})); assert.equal(out.status,206);assert.equal(out.headers.get("Content-Encoding"),null);assert.equal(out.headers.get("Content-Range"),"bytes 0-4/20");
({out}=await test({range:"bytes=0-4",coding:"gzip,identity;q=0",status:206}));assert.equal(out.status,406);
({out}=await test({status:304}));assert.equal(out.status,304);assert.equal(out.body,null);
({out}=await test({upstream:{"Content-Encoding":"gzip"}}));assert.equal(out.headers.get("Content-Length"),"5");assert.equal(out.headers.get("ETag"),'"xyz"');
({out}=await test({path:URL0.replace("fee-schedules.csv","../manifest.json")}));assert.equal(out.headers.get("Content-Encoding"),null);
({out}=await test({origin:"https://bad.example"}));assert.notEqual(out.status,200);assert.equal(out.headers.get("Content-Encoding"),null);
console.log("CSV gateway negotiation and unchanged cache inputs passed");
