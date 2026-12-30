// Dated MWDOC regional retail water service-area snapshots; not DDW Verified records.
// Byte-exact source evidence; topology audited independently. No geometry repair.
const freezeDeep = v => { if(v && typeof v === "object"){for(const child of Object.values(v))freezeDeep(child);Object.freeze(v);}return v; };
const M = freezeDeep({"source_kind":"regional_published_retail_water_service_area","lastDataEdit":"2022-12-08","overlapSHA256":"e6302f9a4657118ee80c3df35a488298a509684347b93b812a0e8bd55dbb687d","disclaimer":"MWDOC-published regional retail water service-area snapshot. Source last data edit December 8, 2022, not an effective date. This is not a DDW Verified record or a legal agency boundary. It does not establish current service, parcel connection availability, wastewater or wholesale coverage, fee applicability, assessments, payments, or zero fees. Geometric place overlap (including approximately 100%) is not full service coverage.","snapshots":[{"id":"retail-mwdoc-moulton-niguel-oid38","source_kind":"regional_published_retail_water_service_area","label":"Moulton Niguel Water District","objectId":38,"attributes":{"OBJECTID":38,"CDR_ID":"19","SA_ID":1431,"SA_ABBR":"MNWD","SA_NAME":"MOULTON NIGUEL WATER DISTRICT","SUB_SA_NAME":"MOULTON NIGUEL WATER DISTRICT","SA_DESC":" ","MWDOC_Agen":"YES","SQ_MILES":37.609836966919914,"ACRES":24070.295655706097},"sourceAuthority":"Municipal Water District of Orange County (MWDOC), CDR","sourceUrl":"https://services3.arcgis.com/kBkwjVOhc0QonEjP/ArcGIS/rest/services/Retailers_Water_Service_Areas_20221208/FeatureServer/0/query?where=OBJECTID%3D38+AND+SA_NAME%3D%27MOULTON+NIGUEL+WATER+DISTRICT%27&outFields=OBJECTID%2CCDR_ID%2CSA_ID%2CSA_ABBR%2CSA_NAME%2CSUB_SA_NAME%2CSA_DESC%2CMWDOC_Agen%2CSQ_MILES%2CACRES&returnGeometry=true&outSR=4326&f=geojson","metadataUrl":"https://services3.arcgis.com/kBkwjVOhc0QonEjP/ArcGIS/rest/services/Retailers_Water_Service_Areas_20221208/FeatureServer/0","lastDataEdit":"2022-12-08","retrievedUtc":"2026-12-30T04:46:15.510717+00:00","sha256":"9c328c22888b1020d71ebe149076f30ccf8fe5949882716df4d1e21353ac2894","bytes":142110,"geometryType":"MultiPolygon","bounds":[[-117.761108216577,33.4835976635114],[-117.648744236263,33.6424722907191]],"areaSqmi":37.612713635159245,"nativeCrs":"EPSG:6426","downloadCrs":"EPSG:4326","areaCrs":"EPSG:3310","color":"#8a531d"},{"id":"retail-mwdoc-santa-margarita-oid34","source_kind":"regional_published_retail_water_service_area","label":"Santa Margarita Water District","objectId":34,"attributes":{"OBJECTID":34,"CDR_ID":"56","SA_ID":1432,"SA_ABBR":"SMWD","SA_NAME":"SANTA MARGARITA WATER DISTRICT","SUB_SA_NAME":"SANTA MARGARITA WATER DISTRICT","SA_DESC":"SANTA MARGARITA WATER DISTRICT","MWDOC_Agen":"YES","SQ_MILES":110.91095015061474,"ACRES":70983.00808718477},"sourceAuthority":"Municipal Water District of Orange County (MWDOC), CDR","sourceUrl":"https://services3.arcgis.com/kBkwjVOhc0QonEjP/ArcGIS/rest/services/Retailers_Water_Service_Areas_20221208/FeatureServer/0/query?where=OBJECTID%3D34+AND+SA_NAME%3D%27SANTA+MARGARITA+WATER+DISTRICT%27&outFields=OBJECTID%2CCDR_ID%2CSA_ID%2CSA_ABBR%2CSA_NAME%2CSUB_SA_NAME%2CSA_DESC%2CMWDOC_Agen%2CSQ_MILES%2CACRES&returnGeometry=true&outSR=4326&f=geojson","metadataUrl":"https://services3.arcgis.com/kBkwjVOhc0QonEjP/ArcGIS/rest/services/Retailers_Water_Service_Areas_20221208/FeatureServer/0","lastDataEdit":"2022-12-08","retrievedUtc":"2026-12-30T04:46:15.915460+00:00","sha256":"e67fc530fe7035b98e33db750e4396cc082fb5460848992fe85737939e87115b","bytes":103166,"geometryType":"Polygon","bounds":[[-117.686776827176,33.4517092510542],[-117.509221345834,33.6752666959572]],"areaSqmi":110.91947519879214,"nativeCrs":"EPSG:6426","downloadCrs":"EPSG:4326","areaCrs":"EPSG:3310","color":"#8a531d"}]});
export const RETAIL_SNAPSHOTS=M.snapshots;
export const RETAIL_OVERLAPS_SHA256=M.overlapSHA256;
export const RETAIL_SOURCE_KIND=M.source_kind;
export const RETAIL_DISCLAIMER=M.disclaimer;
const sourceById=id=>RETAIL_SNAPSHOTS.find(s=>s.id===id);
const requireRetail=ok=>{if(!ok)throw Error("Unexpected reviewed MWDOC retail snapshot");};
const same=(a,b)=>a[0]===b[0]&&a[1]===b[1];
async function pinnedJSON(bytes,digest,size=null) {
  requireRetail(bytes instanceof Uint8Array && (size===null || bytes.byteLength===size));
  // Copy before the async digest to prevent a caller changing retained bytes.
  const raw = new Uint8Array(bytes);
  const actual=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",raw)), b=>b.toString(16).padStart(2,"0")).join("");
  if(actual!==digest)throw Error("Unreviewed MWDOC retail source revision");
  return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw));
}
export function validateRetailSnapshot(id,fc,overlap){
  const s=sourceById(id);
  requireRetail(s && fc?.type==="FeatureCollection" && !fc.error && !fc.exceededTransferLimit && !fc.properties?.exceededTransferLimit && Array.isArray(fc.features) && fc.features.length===1);
  const f=fc.features[0],p=f?.properties,g=f?.geometry;
  requireRetail(f?.type==="Feature"&&f.id===s.objectId&&p&&JSON.stringify(Object.keys(p).sort())===JSON.stringify(Object.keys(s.attributes).sort()));
  requireRetail(Object.keys(s.attributes).every(k=>p[k]===s.attributes[k])&&p.OBJECTID===s.objectId&&p.SA_NAME===p.SUB_SA_NAME&&p.MWDOC_Agen==="YES"&&!p.SA_NAME.includes("SHARED")&&g?.type===s.geometryType);
  const polys=g.type==="Polygon"?[g.coordinates]:g.coordinates,bounds=[Infinity,Infinity,-Infinity,-Infinity];
  requireRetail(Array.isArray(polys)&&polys.length>0);
  for(const poly of polys){
    requireRetail(Array.isArray(poly)&&poly.length>0);
    for(const ring of poly){
      requireRetail(Array.isArray(ring)&&ring.length>=4);
      let area=0;
      for(const [i,pt] of ring.entries()){
        requireRetail(Array.isArray(pt)&&pt.length===2&&pt.every(Number.isFinite)&&Math.abs(pt[0])<=180&&Math.abs(pt[1])<=90);
        bounds[0]=Math.min(bounds[0],pt[0]);bounds[1]=Math.min(bounds[1],pt[1]);bounds[2]=Math.max(bounds[2],pt[0]);bounds[3]=Math.max(bounds[3],pt[1]);
        if(i){const prev=ring[i-1],origin=ring[0];area+=(prev[0]-origin[0])*(pt[1]-origin[1])-(pt[0]-origin[0])*(prev[1]-origin[1]);}
      }
      requireRetail(same(ring[0],ring.at(-1))&&Number.isFinite(area)&&area!==0);
    }
  }
  requireRetail(bounds.every((v,i)=>v===s.bounds.flat()[i]));
  requireRetail(overlap?.vintage==="ACS 2026 January 1, 2026"&&overlap.areaCrs==="EPSG:3310"&&overlap.source_kind===RETAIL_SOURCE_KIND&&Array.isArray(overlap.overlays)&&overlap.overlays.length===RETAIL_SNAPSHOTS.length&&new Set(overlap.overlays.map(x=>x.id)).size===RETAIL_SNAPSHOTS.length);
  const o=overlap.overlays.find(x=>x.id===id);
  requireRetail(o?.source_kind===RETAIL_SOURCE_KIND&&o.objectId===s.objectId&&o.geometrySha256===s.sha256&&o.areaSqmi===s.areaSqmi&&Array.isArray(o.places)&&Array.isArray(o.sourcePlaceLayers)&&o.sourcePlaceLayers.length===2);
  requireRetail(o.sourcePlaceLayers.map(x=>x.layer).sort((a,b)=>a-b).join(",")==="28,30"&&o.sourcePlaceLayers.every(x=>/^[a-f0-9]{64}$/.test(x.sha256)&&Number.isSafeInteger(x.bytes)&&x.bytes>0));
  const seen=new Set(),pct=n=>Number.isFinite(n)&&n>=0&&n<=100+1e-8;
  for(const p of o.places){
    requireRetail(/^06\d{5}$/.test(p.geoid)&&!seen.has(p.geoid)&&typeof p.name==="string"&&p.name.length>0&&
      ((["21","25","43"].includes(p.lsadc)&&p.place_kind==="incorporated municipality")||(p.lsadc==="57"&&p.place_kind==="census-designated place (not a municipality)"))&&
      Number.isFinite(p.area_sqmi)&&p.area_sqmi>0&&p.area_sqmi<=s.areaSqmi+1e-8&&pct(p.percent_source_area)&&pct(p.percent_place_area)&&p.edge_contact_review===(p.area_sqmi<.001));
    seen.add(p.geoid);
  }
  return {source:s,places:o.places,placeVintage:overlap.vintage,disclaimer:RETAIL_DISCLAIMER,data:{type:"FeatureCollection",features:[{type:"Feature",properties:{kind:RETAIL_SOURCE_KIND,record:s.id},geometry:g}]}};
}
const reviewed=new WeakSet();
export async function verifyRetailSnapshot(id,geometryBytes,overlapBytes) {
  const s=sourceById(id);requireRetail(s);
  const [fc,overlap]=await Promise.all([pinnedJSON(geometryBytes,s.sha256,s.bytes),pinnedJSON(overlapBytes,RETAIL_OVERLAPS_SHA256)]);
  const result=freezeDeep(validateRetailSnapshot(id,fc,overlap));reviewed.add(result);return result;
}
export function registerRetailSnapshot(map,proof) {
  if(!reviewed.has(proof))throw Error("Require reviewed regional retail snapshot");
  const s=proof.source,id=s.id,l=id+"-outline";
  if(map.getSource(id)||map.getLayer(l))throw Error("Retail snapshot already registered");
  try {
    map.addSource(id,{type:"geojson",data:structuredClone(proof.data)});
    if(!map.getSource(id))throw Error("Source unavailable");
    map.addLayer({id:l,type:"line",source:id,layout:{visibility:"none"},paint:{"line-color":s.color,"line-width":3,"line-dasharray":[2,1]}});
    if(!map.getLayer(l))throw Error("Layer unavailable");
    return id;
  } catch(e) {
    // Best-effort cleanup: removal itself may fail. The caller must fail closed
    // and remove the map if registration fails; this is not a transaction.
    try {if(map.getLayer(l))map.removeLayer(l);}catch{}
    try {if(map.getSource(id))map.removeSource(id);}catch{}
    throw e;
  }
}
