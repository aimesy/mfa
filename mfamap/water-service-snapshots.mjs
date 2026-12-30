// Exact private SABL source snapshots; not a legal boundary/service/fee resolver.
// No geometry repair or change in source vintage. This module is not deployed.
const freezeDeep = v => { if(v && typeof v === "object"){for(const child of Object.values(v))freezeDeep(child);Object.freeze(v);}return v; };
const M = freezeDeep({"metadataSha256":"f054bca85e3c103a8cc4b98531c4eec196efd14c74111ff6d30bfd5ea6f8607b","metadataUrl":"https://gispublic.waterboards.ca.gov/portalserver/rest/services/Drinking_Water/California_Drinking_Water_System_Area_Boundaries/FeatureServer/0?f=pjson","metadataVintageUrl":"https://gispublic.waterboards.ca.gov/portal/sharing/rest/content/items/fbba842bf134497c9d611ad506ec48cc/info/metadata/metadata.xml?format=default&output=html","overlapSHA256":"7c36173ebd3f8a47a16b9026499ba80e8666701439b31a2edbf4b616b41e1383","disclaimer":"Selected verified drinking-water service-area records from the statewide dataset. The source record type and verification/edit dates describe the supplied dataset, not effective legal or current boundaries. Geometric overlap does not establish a parcel connection, service availability, wastewater/recycled/wholesale coverage, fee applicability, assessment, payment, or zero charge. Incorporated places and census-designated places are displayed separately. Even approximately 100% geometric overlap (including Hemet city and East Hemet CDP) does not establish full service, connection availability, or fee liability.","sourceAuthority":"SWRCB Division of Drinking Water System Area Boundary Layer; verified per record not all statewide, dynamic, originally WBT June27 2019.","snapshots":[{"id":"water-otay-ca3710034","label":"Otay Water District","agency":"Otay Water District","sourceName":"OTAY WATER DISTRICT","pwsid":"CA3710034","objectId":9479427,"geometryType":"Polygon","sha256":"fd826c7ca00096d02aa46c647c53f630f73d6868214f05d5ec7970a6caa6ca30","bytes":100783,"sourceUrl":"https://gispublic.waterboards.ca.gov/portalserver/rest/services/Drinking_Water/California_Drinking_Water_System_Area_Boundaries/FeatureServer/0/query?where=SABL_PWSID%3D%27CA3710034%27&outFields=OBJECTID_1%2CSABL_PWSID%2CBOUNDARY_TYPE%2CWATER_SYSTEM_NUMBER%2CWATER_SYSTEM_NAME%2CCREATED_DATE%2CLAST_EDITED_DATE%2CACTIVITY_STATUS_CD%2CCOUNTY%2CSTATE_CLASSIFICATION%2CVERIFIED_STATUS%2CDT_VERIFIED%2CVERIFIED_TYPE&returnGeometry=true&outSR=4326&f=geojson","retrievedUtc":"2026-12-30T00:49:16.027223+00:00","verifiedUtc":"2023-10-20T07:00:00+00:00","lastEditedUtc":"2024-08-21T06:37:56+00:00","verifiedMillis":1697785200000,"lastEditedMillis":1724222276000,"verifierType":"Water System representative","reportedCounty":"SAN DIEGO","bounds":[[-117.05405164939324,32.54522382964783],[-116.77143469996412,32.794591948693565]],"areaSqmi":123.68819980908374,"color":"#257a89"},{"id":"water-eastern-ca3310009","label":"Eastern Municipal Water District","agency":"Eastern Municipal Water District","sourceName":"EASTERN MUNICIPAL WD","pwsid":"CA3310009","objectId":9479072,"geometryType":"MultiPolygon","sha256":"af6a44915d258c038f786464d68630bca4febe52da3ad6ecc387b736b194f6b3","bytes":72057,"sourceUrl":"https://gispublic.waterboards.ca.gov/portalserver/rest/services/Drinking_Water/California_Drinking_Water_System_Area_Boundaries/FeatureServer/0/query?where=SABL_PWSID%3D%27CA3310009%27&outFields=OBJECTID_1%2CSABL_PWSID%2CBOUNDARY_TYPE%2CWATER_SYSTEM_NUMBER%2CWATER_SYSTEM_NAME%2CCREATED_DATE%2CLAST_EDITED_DATE%2CACTIVITY_STATUS_CD%2CCOUNTY%2CSTATE_CLASSIFICATION%2CVERIFIED_STATUS%2CDT_VERIFIED%2CVERIFIED_TYPE&returnGeometry=true&outSR=4326&f=geojson","retrievedUtc":"2026-12-30T00:49:24.370868+00:00","verifiedUtc":"2023-10-20T07:00:00+00:00","lastEditedUtc":"2023-10-21T05:29:50+00:00","verifiedMillis":1697785200000,"lastEditedMillis":1697866190000,"verifierType":"Water System representative","reportedCounty":"RIVERSIDE","bounds":[[-117.32235218497028,33.441651974090746],[-116.58698308548328,33.997257942134574]],"areaSqmi":557.5917845783397,"color":"#365eaa"},{"id":"water-point-reyes-ca2110006","label":"North Marin Water District — Point Reyes water system","agency":"North Marin Water District","sourceName":"NORTH MARIN WD - PT. REYES","pwsid":"CA2110006","objectId":9476399,"geometryType":"Polygon","sha256":"03412c08bcad1b68658ece4013e97e4124aa10c2342e71e8f4e4df3397cb6f50","bytes":85130,"sourceUrl":"https://gispublic.waterboards.ca.gov/portalserver/rest/services/Drinking_Water/California_Drinking_Water_System_Area_Boundaries/FeatureServer/0/query?where=SABL_PWSID%3D%27CA2110006%27&outFields=OBJECTID_1%2CSABL_PWSID%2CBOUNDARY_TYPE%2CWATER_SYSTEM_NUMBER%2CWATER_SYSTEM_NAME%2CCREATED_DATE%2CLAST_EDITED_DATE%2CACTIVITY_STATUS_CD%2CCOUNTY%2CSTATE_CLASSIFICATION%2CVERIFIED_STATUS%2CDT_VERIFIED%2CVERIFIED_TYPE&returnGeometry=true&outSR=4326&f=geojson","retrievedUtc":"2026-12-30T00:49:44.660959+00:00","verifiedUtc":"2026-10-14T07:00:00+00:00","lastEditedUtc":"2026-10-15T05:14:57+00:00","verifiedMillis":1791961200000,"lastEditedMillis":1792041297000,"verifierType":"District / LPA staff member","reportedCounty":"MARIN","bounds":[[-122.86383753496682,38.01403857819041],[-122.7518285443476,38.09542927398461]],"areaSqmi":12.008135760430978,"color":"#2f7e53"}]});
export const WATER_SNAPSHOTS = M.snapshots;
export const WATER_OVERLAPS_SHA256 = M.overlapSHA256;
export const WATER_DISCLAIMER = M.disclaimer;
export const WATER_METADATA_URL = M.metadataUrl;
export const WATER_METADATA_VINTAGE_URL = M.metadataVintageUrl;
const sourceById = id => WATER_SNAPSHOTS.find(s=>s.id===id);
const requireWater = ok => { if(!ok) throw Error("Unexpected reviewed water-service snapshot"); };
const same=(a,b)=>a[0]===b[0]&&a[1]===b[1];
const fields = ["OBJECTID_1","SABL_PWSID","BOUNDARY_TYPE","WATER_SYSTEM_NUMBER","WATER_SYSTEM_NAME","CREATED_DATE","LAST_EDITED_DATE","ACTIVITY_STATUS_CD","COUNTY","STATE_CLASSIFICATION","VERIFIED_STATUS","DT_VERIFIED","VERIFIED_TYPE"].sort();
async function pinnedJSON(bytes,digest,size=null) {
  requireWater(bytes instanceof Uint8Array && (size===null || bytes.byteLength===size));
  // Copy before the async digest to prevent a caller changing retained bytes.
  const raw = new Uint8Array(bytes);
  const actual=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",raw)), b=>b.toString(16).padStart(2,"0")).join("");
  if(actual!==digest)throw Error("Unreviewed water-service source revision");
  return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw));
}
// Structural checks supplement independent GEOS topology audit; never repair.
export function validateWaterSnapshot(id,fc,overlap) {
  const s=sourceById(id);
  requireWater(s && fc?.type==="FeatureCollection" && !fc.error && !fc.exceededTransferLimit && !fc.properties?.exceededTransferLimit && Array.isArray(fc.features) && fc.features.length===1);
  const f=fc.features[0],p=f?.properties,g=f?.geometry;
  requireWater(f?.type==="Feature" && f.id===s.objectId && p && JSON.stringify(Object.keys(p).sort())===JSON.stringify(fields));
  requireWater(p.OBJECTID_1===s.objectId && p.SABL_PWSID===s.pwsid && p.WATER_SYSTEM_NUMBER===s.pwsid && p.WATER_SYSTEM_NAME===s.sourceName &&
    p.BOUNDARY_TYPE==="Water Service Area" && p.VERIFIED_STATUS==="Verified" && p.ACTIVITY_STATUS_CD.trim()==="A" && p.STATE_CLASSIFICATION==="COMMUNITY" &&
    p.COUNTY===s.reportedCounty && p.DT_VERIFIED===s.verifiedMillis && p.LAST_EDITED_DATE===s.lastEditedMillis && p.VERIFIED_TYPE===s.verifierType && g?.type===s.geometryType);
  const polys=g.type==="Polygon"?[g.coordinates]:g.coordinates,bounds=[Infinity,Infinity,-Infinity,-Infinity];
  requireWater(Array.isArray(polys)&&polys.length>0);
  for(const poly of polys){
    requireWater(Array.isArray(poly)&&poly.length>0);
    for(const ring of poly){
      requireWater(Array.isArray(ring)&&ring.length>=4);
      let area=0;
      for(const [i,pt] of ring.entries()){
        requireWater(Array.isArray(pt)&&pt.length===2&&pt.every(Number.isFinite)&&Math.abs(pt[0])<=180&&Math.abs(pt[1])<=90);
        bounds[0]=Math.min(bounds[0],pt[0]);bounds[1]=Math.min(bounds[1],pt[1]);bounds[2]=Math.max(bounds[2],pt[0]);bounds[3]=Math.max(bounds[3],pt[1]);
        if(i){const prev=ring[i-1],origin=ring[0];area+=(prev[0]-origin[0])*(pt[1]-origin[1])-(pt[0]-origin[0])*(prev[1]-origin[1]);}
      }
      requireWater(same(ring[0],ring.at(-1))&&Number.isFinite(area)&&area!==0);
    }
  }
  requireWater(bounds.every((v,i)=>v===s.bounds.flat()[i]));
  requireWater(overlap?.vintage==="ACS 2026 January 1, 2026" && overlap.areaCrs==="EPSG:3310" && Array.isArray(overlap.overlays)&&overlap.overlays.length===WATER_SNAPSHOTS.length &&
     new Set(overlap.overlays.map(x=>x.id)).size===WATER_SNAPSHOTS.length);
  const o=overlap.overlays.find(x=>x.id===id);
  requireWater(o?.pwsid===s.pwsid&&o.geometrySha256===s.sha256&&o.areaSqmi===s.areaSqmi&&Array.isArray(o.places)&&Array.isArray(o.sourcePlaceLayers)&&o.sourcePlaceLayers.length===2);
  requireWater(o.sourcePlaceLayers.map(x=>x.layer).sort((a,b)=>a-b).join(",")==="28,30");
  const seen=new Set(),pct=n=>Number.isFinite(n)&&n>=0&&n<=100+1e-8;
  for(const p of o.places){
    requireWater(/^06\d{5}$/.test(p.geoid)&&!seen.has(p.geoid)&&typeof p.name==="string"&&p.name.length>0&&
      ((p.lsadc==="25"&&p.place_kind==="incorporated municipality")||(p.lsadc==="57"&&p.place_kind==="census-designated place (not a municipality)"))&&
      Number.isFinite(p.area_sqmi)&&p.area_sqmi>0&&p.area_sqmi<=s.areaSqmi+1e-8&&pct(p.percent_system_area)&&pct(p.percent_place_area)&&p.edge_contact_review===(p.area_sqmi<.001));
    seen.add(p.geoid);
  }
  return {source:s,places:o.places,placeVintage:overlap.vintage,disclaimer:WATER_DISCLAIMER,data:{type:"FeatureCollection",features:[{type:"Feature",properties:{kind:"reviewed drinking-water service area snapshot",system:s.pwsid},geometry:g}]}};
}
const reviewed=new WeakSet();
export async function verifyWaterSnapshot(id,geometryBytes,overlapBytes) {
  const s=sourceById(id);requireWater(s);
  const [fc,overlap]=await Promise.all([pinnedJSON(geometryBytes,s.sha256,s.bytes),pinnedJSON(overlapBytes,WATER_OVERLAPS_SHA256)]);
  const result=freezeDeep(validateWaterSnapshot(id,fc,overlap));reviewed.add(result);return result;
}
export function registerWaterSnapshot(map,proof) {
  if(!reviewed.has(proof))throw Error("Require verified water-service snapshot");
  const s=proof.source,id=s.id,l=id+"-outline";
  if(map.getSource(id)||map.getLayer(l))throw Error("Water-service snapshot already registered");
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
