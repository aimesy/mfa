const SD="https://webmaps.sandiego.gov/arcgis/rest/services/";
const FR="https://services2.arcgis.com/WkBUojyNPhsWOk1W/arcgis/rest/services/";
export const PARCEL_SOURCES={
 "san-diego":{
  parcel:{url:SD+"DoIT_Public/DoIT_Public/MapServer/4",fields:"APN,APN_8,SITUS_JURIS,OVERLAY_JURIS",sha:"ba03597b6e3459ebd83f9f4031da313700fdc09aa26dfaa31df902c060e91aa4"},
  city:{url:SD+"DoIT_Public/DoIT_Public/MapServer/7",fields:"Name,CODE,OBJECTID",sha:"270ca66afea813af8644eabd946b8af5ebc5e051ee96508a361c91182040880a"},
  zone:{url:SD+"Planning/PLN_LongRangePlanning/MapServer/27",fields:"ZONE_NAME,IMP_DATE,ORDNUM,OBJECTID",sha:"6908747ac93e544edbbe78287b00c54e1ad26a362fb1a03f7889ef1c279ce0ac"},
  terms:"https://www.sangis.org/", pattern:/^\d{10}$/, bounds:[-117.5,32.45,-116.8,33.2]
 },
 fresno:{
  parcel:{url:FR+"Parcels_GIS_Hub/FeatureServer/11",fields:"APN,APNLevel,InsideCity,Zoning",sha:"05b6e5d4a45d7f857569f2f12c91d89e367df0c54638343d78a880c1a871486a"},
  city:{url:FR+"City_Limits_GIS_Hub/FeatureServer/10",fields:"Label,ObjectID",sha:"bc1b013762ec77916ef5013e33a90ffe410dd46e07751a7758bf3876da0ca3aa"},
  zone:{url:FR+"Zoning_GIS_Hub/FeatureServer/26",fields:"APN,Zoning,ZoningDescription,ZoningOverlay,OBJECTID",sha:"e65fca4cdc01f80603eb20a5bd88992c26e28fdad6e022ff9991207c2e12576d"},
  terms:"https://www.fresno.gov/planning/gis-mapping/",pattern:/^\d{8}[A-Z]?$/,bounds:[-120.2,36.5,-119.4,37.1]
 }
};
const LIMIT=4,MAX_BYTES=900000,MAX_VERTICES=12000,SEP=0.5;
const finitePoint=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite);
const insideBounds=(p,b)=>finitePoint(p)&&p[0]>=b[0]&&p[0]<=b[2]&&p[1]>=b[1]&&p[1]<=b[3];
const same=(a,b)=>a[0]===b[0]&&a[1]===b[1];
const xy=p=>[p[0]*80000,p[1]*110000]; // conservative projected scales for both cities
const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
const edge=(a,b)=>({a,b,l:Math.min(a[0],b[0]),r:Math.max(a[0],b[0]),d:Math.min(a[1],b[1]),u:Math.max(a[1],b[1])});
function near(p,e,m){
 const dx=e.b[0]-e.a[0],dy=e.b[1]-e.a[1],q=Math.max(0,Math.min(1,((p[0]-e.a[0])*dx+(p[1]-e.a[1])*dy)/(dx*dx+dy*dy)));
 return (p[0]-e.a[0]-q*dx)**2+(p[1]-e.a[1]-q*dy)**2<=m*m;
}
function touch(a,b,m=0){
 if(a.l>b.r+m||a.r<b.l-m||a.d>b.u+m||a.u<b.d-m)return false;
 if(a.l<=b.r&&a.r>=b.l&&a.d<=b.u&&a.u>=b.d&&cross(a.a,a.b,b.a)*cross(a.a,a.b,b.b)<=0&&cross(b.a,b.b,a.a)*cross(b.a,b.b,a.b)<=0)return true;
 return m>0&&(near(a.a,b,m)||near(a.b,b,m)||near(b.a,a,m)||near(b.b,a,m));
}
const inside=(p,edges)=>{let odd=false;for(const {a,b} of edges)if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<a[0]+(p[1]-a[1])*(b[0]-a[0])/(b[1]-a[1]))odd=!odd;return odd;};
const contains=(p,poly)=>inside(p,poly[0].edges)&&!poly.slice(1).some(r=>inside(p,r.edges));
const fail=()=>{throw Error("Invalid polygon or source geometry");};
function shape(g){
 if(!g||!Array.isArray(g.rings)||!g.rings.length||g.rings.length>100)fail();
 let count=0;
 const rings=g.rings.map((pts,id)=>{
  if(!Array.isArray(pts)||pts.length<4||!pts.every(p=>insideBounds(p,[-125,32,-114,42]))||!same(pts[0],pts.at(-1)))fail();
  count+=pts.length;if(count>MAX_VERTICES)fail();
  const coords=pts.map(xy),edges=coords.slice(1).map((p,i)=>edge(coords[i],p));
  if(edges.some(e=>same(e.a,e.b))||Math.abs(edges.reduce((n,e)=>n+cross(coords[0],e.a,e.b),0))<=0)fail();
  return {id,pts,edges};
 });
 const edges=rings.flatMap(r=>r.edges.map((e,i)=>({e,r:r.id,i,n:r.edges.length}))).sort((a,b)=>a.e.l-b.e.l);
 for(let i=0;i<edges.length;i++){
  const a=edges[i];
  for(let j=i+1;j<edges.length&&edges[j].e.l<=a.e.r;j++){
   const b=edges[j];
   if(a.r===b.r&&((a.i+1)%a.n===b.i||(b.i+1)%b.n===a.i)){
    const [first,next]=(a.i+1)%a.n===b.i?[a.e,b.e]:[b.e,a.e];
    if(near(next.b,first,1e-7)||near(first.a,next,1e-7))fail();
   }else if(touch(a.e,b.e))fail();
  }
 }
 for(const r of rings){
  const parents=rings.filter(q=>q!==r&&inside(r.edges[0].a,q.edges));
  r.depth=parents.length;r.parent=parents.sort((a,b)=>rings.filter(q=>q!==b&&inside(b.edges[0].a,q.edges)).length-rings.filter(q=>q!==a&&inside(a.edges[0].a,q.edges)).length)[0]?.id;
 }
 const polys=rings.filter(r=>r.depth%2===0).map(r=>[r,...rings.filter(q=>q.parent===r.id&&q.depth===r.depth+1)]);
 if(!polys.length)fail();
 const coordinates=polys.map(p=>p.map(r=>r.pts));
 return {polys,edges:rings.flatMap(r=>r.edges),geometry:{type:coordinates.length===1?"Polygon":"MultiPolygon",coordinates:coordinates.length===1?coordinates[0]:coordinates}};
}
function strictPoint(s,p){
 const v=xy(p);return s.polys.some(q=>contains(v,q))&&!s.edges.some(e=>near(v,e,SEP));
}
function strictCover(parcel,zone){
 for(const p of parcel.polys){
  if(zone.polys.filter(z=>contains(p[0].edges[0].a,z)).length!==1)return false;
  if(zone.polys.some(z=>z.some(r=>contains(r.edges[0].a,p))))return false;
 }
 return !parcel.edges.some(e=>zone.edges.some(t=>touch(e,t,SEP)));
}
export {shape as validateParcelShape,strictCover,strictPoint};
function normalize(s,config){
 if(typeof s!=="string"||!config.pattern.test(s.trim().toUpperCase()))throw Error("Enter exact full parcel number");
 return s.trim().toUpperCase();
}
async function readBounded(r){
 if(!r.ok)throw Error("Source unavailable");
 if(!r.body?.getReader)throw Error("No bounded source stream");
 const rd=r.body.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});let raw="",bytes=0;
 try{for(;;){const {value,done}=await rd.read();if(done)break;bytes+=value.byteLength;if(bytes>MAX_BYTES)throw Error("Source too large");raw+=decoder.decode(value,{stream:true});}raw+=decoder.decode();}
 finally{await rd.cancel().catch(()=>{});}
 const v=JSON.parse(raw);
 if(v.error||v.exceededTransferLimit||!Array.isArray(v.features)||v.features.length>=LIMIT)throw Error("Source incomplete or ambiguous");
 return v;
}
function geometryParams(point,geometry,rel){
 return {geometry:JSON.stringify(point?{x:point[0],y:point[1],spatialReference:{wkid:4326}}:{rings:geometry.rings,spatialReference:{wkid:4326}}),geometryType:point?"esriGeometryPoint":"esriGeometryPolygon",inSR:"4326",spatialRel:rel};
}
export async function cityParcel(mode,{point,apn},{fetcher=globalThis.fetch,signal,timeoutMs=12000}={}){
 const cfg=PARCEL_SOURCES[mode];if(!cfg||((point==null)===(apn==null)))throw Error("Choose one point or APN");
 if(point&&!insideBounds(point,cfg.bounds))return {status:"outside"};
 const abort=signal?AbortSignal.any([signal,AbortSignal.timeout(timeoutMs)]):AbortSignal.timeout(timeoutMs);
 async function query(source,params,geom){
  const body=new URLSearchParams({f:"json",where:"1=1",outFields:source.fields,returnGeometry:geom?"true":"false",outSR:"4326",resultRecordCount:String(LIMIT),...params});
  const r=await fetcher(source.url+"/query",{method:"POST",body,signal:abort,redirect:"error",credentials:"omit",referrerPolicy:"no-referrer",cache:"no-store"});
  const data=await readBounded(r);
  if(geom&&(data.spatialReference?.wkid!==4326||data.geometryType!=="esriGeometryPolygon"))throw Error("Unexpected geometry CRS");
  return data.features.map(f=>{if(!f.attributes||typeof f.attributes!=="object"||(geom&&!f.geometry))throw Error("Invalid source record");return f;});
 }
 const exact=apn!=null?normalize(apn,cfg):null;
 const rows=await query(cfg.parcel,exact?{where:"APN = '"+exact+"'"}:geometryParams(point,null,"esriSpatialRelIntersects"),true);
 if(rows.length!==1)return {status:rows.length?"ambiguous":"missing"};
 const a=rows[0].attributes,id=normalize(a.APN,cfg),g=rows[0].geometry,parcel=shape(g);
 if(exact&&id!==exact)return {status:"mismatch"};
 if(point){
  if(!strictPoint(parcel,point))return {status:"edge"};
  const byAPN=await query(cfg.parcel,{where:"APN = '"+id+"'"},true);
  if(byAPN.length!==1||byAPN[0].attributes.APN!==id||cfg.parcel.fields.split(",").some(k=>a[k]!==byAPN[0].attributes[k])||JSON.stringify(byAPN[0].geometry.rings)!==JSON.stringify(g.rings))return {status:"mismatch"};
 }
 const validCityAttrs=mode==="fresno"?a.InsideCity==="city":a.SITUS_JURIS==="SD"&&a.OVERLAY_JURIS==="SD"&&a.APN_8===id.slice(0,8);
 if(!validCityAttrs)return {status:"city-unconfirmed"};
 const covering=await query(cfg.city,geometryParams(null,g,"esriSpatialRelWithin"),false);
 if(covering.length!==1)return {status:"city-unconfirmed"};
 const ca=covering[0].attributes;
 if(mode==="fresno"?(ca.Label!=="city"||ca.ObjectID!==1):(ca.Name!=="SAN DIEGO"||ca.CODE!=="SD"||ca.OBJECTID!==54))return {status:"city-unconfirmed"};
 let zoning={kind:"unknown"};
 try{
  const zones=await query(cfg.zone,geometryParams(null,g,"esriSpatialRelIntersects"),true);
  const labels=[...new Set(zones.map(z=>mode==="fresno"?z.attributes.Zoning:z.attributes.ZONE_NAME).filter(v=>typeof v==="string"&&v.length>0&&v.length<=80))].sort();
  zoning={kind:"context",labels};
  if(zones.length===1&&labels.length===1){
   const z=zones[0],attrs=z.attributes;
   const sameAPN=mode!=="fresno"||(attrs.APN===id&&attrs.Zoning===a.Zoning);
   if(sameAPN&&strictCover(parcel,shape(z.geometry))){
    zoning={kind:"whole",labels,description:mode==="fresno"?String(attrs.ZoningDescription??"").slice(0,120):"",overlay:mode==="fresno"?String(attrs.ZoningOverlay??"").slice(0,120):"",ordinance:mode==="san-diego"?String(attrs.ORDNUM??"").slice(0,100):"",sourceDate:mode==="san-diego"&&Number.isFinite(attrs.IMP_DATE)?new Date(attrs.IMP_DATE).toISOString().slice(0,10):null};
   }
  }
 }catch{ /* parcel independently confirmed; zone remains unknown */ }
 const all=g.rings.flat();const bounds=[Math.min(...all.map(p=>p[0])),Math.min(...all.map(p=>p[1])),Math.max(...all.map(p=>p[0])),Math.max(...all.map(p=>p[1]))];
 return {status:"confirmed",apn:id,feature:{type:"Feature",properties:{},geometry:parcel.geometry},bounds,zoning,checkedAt:new Date().toISOString(),sources:{parcel:cfg.parcel.url,city:cfg.city.url,zone:cfg.zone.url,terms:cfg.terms},fireRate:null};
}
