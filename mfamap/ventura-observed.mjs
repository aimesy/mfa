const BASE="https://map.cityofventura.net/arcgis/rest/services/CityShift/";
const FEE_LAYER="EnerGovEnt/MapServer/2", PERMIT_LAYER="EnerGovEnt/MapServer/0", PARCEL_LAYER="searchpublic/MapServer/16";
const apnPattern=/^\d{3}-\d-\d{3}-\d{3}$/;
const numberPattern=/^[A-Z0-9][A-Z0-9-]{1,48}$/;
const MAX_PERMITS=30, MAX_FEES=250, MAX_BODY=600000;
const inBounds=([lon,lat])=>Number.isFinite(lon)&&Number.isFinite(lat)&&lon>=-119.45&&lon<=-119.12&&lat>=34.18&&lat<=34.39;
function normalizeAPN(value) {
  if(typeof value!=="string") throw new Error("Invalid parcel number");
  const s=value.trim();
  if(apnPattern.test(s))return s;
  if(/^\d{10}$/.test(s))return s.replace(/^(\d{3})(\d)(\d{3})(\d{3})$/, "$1-$2-$3-$4");
  throw new Error("Invalid parcel number");
}
function cents(v){if(typeof v!=="number"||!Number.isFinite(v)||Math.abs(v)>100000000||Math.abs(v*100-Math.round(v*100))>1e-5)throw new Error("Invalid fee amount");return Math.round(v*100)}
function unique(rows,key) {
  const seen=new Map();
  for(const row of rows){const id=row[key];if(!Number.isSafeInteger(id)||id<0)throw new Error("Invalid source row ID");if(seen.has(id)&&JSON.stringify(seen.get(id))!==JSON.stringify(row))throw new Error("Conflicting duplicate source ID"); seen.set(id,row);}
  return [...seen.values()];
}
export async function venturaObserved({apn,point},{fetcher=globalThis.fetch,timeoutMs=8000}={}){
  if((apn==null)===(point==null))throw new Error("Select exactly one point or parcel");
  if(point!=null&&(!Array.isArray(point)||point.length!==2||!inBounds(point)))throw new Error("Point outside supported Ventura area");
  const signal=AbortSignal.timeout(timeoutMs);
  async function query(layer,params,limit){
    const url=BASE+layer+"/query?"+new URLSearchParams({f:"json",returnGeometry:"false",...params});
    const r=await fetcher(url,{signal,redirect:"error",credentials:"omit",referrerPolicy:"no-referrer",cache:"no-store"});if(!r.ok)throw new Error("Ventura source unavailable");
    let raw="";
    if(r.body?.getReader){const rd=r.body.getReader(),dec=new TextDecoder();let size=0;try{for(;;){const {value,done}=await rd.read();if(done)break;size+=value.byteLength;if(size>MAX_BODY)throw new Error("Source response too large");raw+=dec.decode(value,{stream:true});} raw+=dec.decode();}finally{await rd.cancel().catch(()=>{});}}else{raw=await r.text();if(raw.length>MAX_BODY)throw new Error("Source response too large");}
    const val=JSON.parse(raw);if(val.error||val.exceededTransferLimit||!Array.isArray(val.features)||val.features.length>limit)throw new Error("Source scope unavailable or exceeds review limit");
    const rows=val.features.map(x=>{if(!x.attributes||typeof x.attributes!=="object")throw new Error("Malformed source record");return x.attributes});
    return [rows,url];
  }
  const n=apn==null?null:normalizeAPN(apn);
  const scope=n?{where:"APN = '"+n+"' OR APN = '"+n.replaceAll("-","")+"'"}:{geometry:JSON.stringify({x:point[0],y:point[1],spatialReference:{wkid:4326}}),geometryType:"esriGeometryPoint",inSR:"4326",spatialRel:"esriSpatialRelIntersects"};
  const [parcelRows,parcelSource]=await query(PARCEL_LAYER,{...scope,outFields:"APN,OBJECTID"},3);
  const parcels=unique(parcelRows,"OBJECTID");if(parcels.length!==1)return {status:parcels.length?"ambiguous":"no-parcel",assessmentTotalCents:null,lines:[],parcelSource};
  const exact=normalizeAPN(parcels[0].APN);if(n&&exact!==n)throw new Error("Source APN mismatch");
  const [permitRows,permitSource]=await query(PERMIT_LAYER,{where:"PARCELNUM = '"+exact+"' OR PARCELNUM = '"+exact.replaceAll("-","")+"'",outFields:"FID,PERMITNUM,PARCELNUM,PTYPENAME,ISSUEDDATE"},MAX_PERMITS);
  const permits=unique(permitRows,"FID");const byNumber=new Map();
  for(const p of permits){if(normalizeAPN(p.PARCELNUM)!==exact||typeof p.PERMITNUM!=="string"||!numberPattern.test(p.PERMITNUM)||byNumber.has(p.PERMITNUM)||typeof p.PTYPENAME!=="string"||p.PTYPENAME.length>200)throw new Error("Invalid or ambiguous permit join");byNumber.set(p.PERMITNUM,p);}
  if(!permits.length)return {status:"no-permit-records",apn:exact,assessmentTotalCents:null,lines:[],parcelSource,permitSource};
  const [feeRows,feeSource]=await query(FEE_LAYER,{where:"PERMITNUM IN ("+permits.map(p=>"'"+p.PERMITNUM+"'").join(",")+")",outFields:"FID,PERMITNUM,FEENAME,FEEAMOUNT"},MAX_FEES);
  const lines=unique(feeRows,"FID").map(f=>{const p=byNumber.get(f.PERMITNUM);if(!p||typeof f.FEENAME!=="string"||!f.FEENAME||f.FEENAME.length>200)throw new Error("Invalid fee join");return {feeID:f.FID,permitNumber:p.PERMITNUM,permitType:p.PTYPENAME,permitIssuedDate:p.ISSUEDDATE??null,feeName:f.FEENAME,assessedCents:cents(f.FEEAMOUNT),feeDate:null}});
  return {status:lines.length?"observed-fees":"no-fee-records",apn:exact,assessmentTotalCents:null,lines,parcelSource,permitSource,feeSource,scope:"Official permit fee entries observed in city GIS; may include non-development charges, incomplete, not payment records or a parcel total.",terms:"https://map.cityofventura.net/"};
}
