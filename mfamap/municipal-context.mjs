/** Private statewide context prototype. Keep source boundaries byte-exact and fail closed. */
const BUFFER_M = 25; // Conservative >50 ft review convention, not legal precision.
const PAD = .001; // 80+ m in California.
const inEnvelope = (b,p) => p[0] >= b[0]-PAD && p[0] <= b[2]+PAD && p[1] >= b[1]-PAD && p[1] <= b[3]+PAD;
const hex = bytes => Array.from(new Uint8Array(bytes), b=>b.toString(16).padStart(2,"0")).join("");
export async function verifiedJSON(raw, expectedSHA, expectedBytes) {
  const b = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
  if (expectedBytes != null && b.byteLength !== expectedBytes) throw Error("Boundary asset byte count mismatch");
  if (!/^[a-f0-9]{64}$/.test(expectedSHA) || hex(await crypto.subtle.digest("SHA-256",b)) !== expectedSHA) throw Error("Boundary asset SHA mismatch");
  return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(b));
}
function polygonTest(poly,p){
  const lonScale=111195*Math.cos(p[1]*Math.PI/180), latScale=111195;
  let first=false,hole=false,edge=false;
  for (let ri=0;ri<poly.length;ri++){
    const r=poly[ri];let inside=false;
    for(let i=0,j=r.length-1;i<r.length;j=i++){
      const a=r[j],b=r[i];
      // Ray crossing in geographic coordinates, not an area calculation.
      if((a[1]>p[1])!==(b[1]>p[1]) && p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])inside=!inside;
      if (!edge && Math.min(a[0],b[0])-PAD<=p[0] && Math.max(a[0],b[0])+PAD>=p[0] && Math.min(a[1],b[1])-PAD<=p[1] && Math.max(a[1],b[1])+PAD>=p[1]){
        const ax=(a[0]-p[0])*lonScale,ay=(a[1]-p[1])*latScale,bx=(b[0]-p[0])*lonScale,by=(b[1]-p[1])*latScale;
        const dx=bx-ax,dy=by-ay,s=dx*dx+dy*dy;
        const t=s>0?Math.max(0,Math.min(1,-(ax*dx+ay*dy)/s)):0;
        if(Math.hypot(ax+t*dx,ay+t*dy)<=BUFFER_M)edge=true;
      }
    }
    if(ri===0)first=inside;else hole ||= inside;
  }
  return {contains:first&&!hole,edge};
}
function classify(g,p){
  if(!g || !["Polygon","MultiPolygon"].includes(g.type))throw Error("Invalid context geometry");
  let contains=false,edge=false;
  for(const poly of g.type==="Polygon"?[g.coordinates]:g.coordinates){
    const r=polygonTest(poly,p);contains ||= r.contains;edge ||= r.edge;
  }
  return {contains,edge};
}
const publicContext = o => ({name:o.name,geoid:o.geoid,kind:o.kind,primary_agency:o.primary_agency,schedule_links:o.schedule_links,schedule_status:o.schedule_status,bbox:o.bbox,geometry:o.geometry});
const unknown = (status,reason) => ({status,reason,county:null,city:null,actual_assessment:null,cost:null});
// expected index SHA should be pinned to versioned code. readAsset gets exact allowlisted name.
export async function lookupMunicipalContext(index,p,readAsset) {
  if (!Array.isArray(p) || p.length!==2 || !p.every(Number.isFinite) || Math.abs(p[0])>180 || Math.abs(p[1])>90) return unknown("invalid","Unusable coordinates");
  if(index?.schema!==1 || index.counties.length!==58 || index.county_count!==58 || index.municipal_count!==483) return unknown("unverified","Incomplete index");
  try{
    const candidates=index.counties.filter(c=>inEnvelope(c.bbox,p));
    const inside=[];
    for(const c of candidates){
      const a=c.asset;
      if(a.file!=="county-"+c.geoid+".json" || !/^06\d{3}$/.test(c.geoid))throw Error("Noncanonical asset name");
      const data=await verifiedJSON(await readAsset(a.file),a.sha256,a.bytes);
      if(data.schema!==1 || data.county.geoid!==c.geoid || !Array.isArray(data.cities) || data.cities.length!==c.city_candidate_count)throw Error("Boundary partition identity mismatch");
      const state=classify(data.county.geometry,p);
      if(state.edge)return unknown("boundary","Near an approximate county boundary; review required");
      if(state.contains)inside.push(data);
    }
    if(inside.length!==1)return unknown(inside.length?"boundary":"outside",inside.length?"County overlap; review required":"Outside the reviewed California county outlines");
    const data=inside[0], cityHits=[];
    for(const c of data.cities){
      if(!inEnvelope(c.bbox,p))continue;
      const result=classify(c.geometry,p);
      if(result.edge)return { ...unknown("boundary","Near an approximate incorporated place boundary; review required"),county:publicContext(data.county)};
      if(result.contains)cityHits.push(c);
    }
    if(cityHits.length>1)return {...unknown("boundary","Incorporated place overlap; review required"),county:publicContext(data.county)};
    return {status:"context",city:cityHits.length?publicContext(cityHits[0]):null,county:publicContext(data.county),actual_assessment:null,cost:null,reason:cityHits.length?"Inside approximate incorporated place; fee eligibility not determined":"County geographic context; not within a mapped incorporated place. Not a legal unincorporated land confirmation."};
  }catch(e){return unknown("unverified","A required county partition failed integrity or identity verification");}
}
