// Official provider-linked 2019 ArcGIS snapshot; not a current boundary.
export const SOURCES = Object.freeze([
  Object.freeze({id:'fallbrook-2019-district',sha:'b0e85a432157f36a0a865b5c9e94b36c858a896d3e9582d4bd2d6d299b767f2e',layer:73,kind:'historical district extent',color:'#20658d'}),
  Object.freeze({id:'fallbrook-2019-sewer',sha:'1088eb8a6293abc0b3eaf0214c3e07672df0238f1bd1731d90c85f856c59d50f',layer:67,kind:'historical sewer district extent',color:'#a76525'}),
]);
export const BOUNDS = Object.freeze([Object.freeze([-117.397557262002,33.314574541871]),Object.freeze([-117.178447364972,33.4700502901083])]);
const EXPECTED_BOUNDS = [BOUNDS.flat(),[-117.262112075411,33.3291714433086,-117.214557622169,33.3951455061072]];
const same=(a,b)=>a[0]===b[0]&&a[1]===b[1];
const requireBoundary=(ok)=>{if(!ok)throw Error('Unexpected historical district geometry');};
function freezeDeep(value){if(value&&typeof value==='object'){for(const child of Object.values(value))freezeDeep(child);Object.freeze(value);}return value;}
// Structural identity/coordinate checks supplement the independently reviewed
// topology and pinned bytes. They never repair or replace either geometry.
export function validateFallbrookSnapshot(d,i){
  const s=SOURCES[i];requireBoundary(s&&d?.type==='FeatureCollection'&&!d.error&&!d.exceededTransferLimit&&!d.properties?.exceededTransferLimit&&Array.isArray(d.features)&&d.features.length===1);
  const f=d.features[0],g=f?.geometry;
  requireBoundary(f?.type==='Feature'&&f.properties?.OBJECTID===1&&g?.type===(i?'MultiPolygon':'Polygon'));
  const polys=g.type==='Polygon'?[g.coordinates]:g.coordinates,bounds=[Infinity,Infinity,-Infinity,-Infinity];
  requireBoundary(Array.isArray(polys)&&polys.length>0);
  for(const polygon of polys){requireBoundary(Array.isArray(polygon)&&polygon.length>0);for(const ring of polygon){requireBoundary(Array.isArray(ring)&&ring.length>=4);let area=0;for(const [j,p] of ring.entries()){requireBoundary(Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&Math.abs(p[0])<=180&&Math.abs(p[1])<=90);bounds[0]=Math.min(bounds[0],p[0]);bounds[1]=Math.min(bounds[1],p[1]);bounds[2]=Math.max(bounds[2],p[0]);bounds[3]=Math.max(bounds[3],p[1]);if(j){const prev=ring[j-1],origin=ring[0];requireBoundary(!same(prev,p));area+=(prev[0]-origin[0])*(p[1]-origin[1])-(p[0]-origin[0])*(prev[1]-origin[1]);}}requireBoundary(same(ring[0],ring.at(-1))&&Number.isFinite(area)&&area!==0);}}
  requireBoundary(bounds.every((n,j)=>n===EXPECTED_BOUNDS[i][j]));
  return {source:s,data:{type:'FeatureCollection',features:[{type:'Feature',geometry:g,properties:{kind:s.kind}}]}};
}
const reviewed = new WeakSet();
export async function verifyFallbrook(bytes) {
  requireBoundary(Array.isArray(bytes)&&bytes.length===SOURCES.length);
  const entries = await Promise.all(SOURCES.map(async (s,i) => {
    const raw=bytes[i];
    if (!(raw instanceof Uint8Array)) throw Error('Require exact source bytes');
    const hex=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',raw)),x=>x.toString(16).padStart(2,'0')).join('');
    if (hex!==s.sha) throw Error('Unreviewed source revision');
    const d=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));
    return validateFallbrookSnapshot(d,i);
  }));
  freezeDeep(entries); reviewed.add(entries); return entries;
}
export function registerFallbrook(map, entries) {
  if (!reviewed.has(entries)) throw Error('Require verified historical layers');
  const ids=entries.map(e=>e.source.id);
  if(ids.some(id=>map.getSource(id)||map.getLayer(id+'-outline'))) throw Error('Historical layer already registered');
  try {
    for(const {source:s,data} of entries) {
      map.addSource(s.id,{type:'geojson',data:structuredClone(data)});
      if(!map.getSource(s.id)) throw Error('Source unavailable');
      map.addLayer({id:s.id+'-outline',type:'line',source:s.id,layout:{visibility:'none'},paint:{'line-color':s.color,'line-width':3,'line-dasharray':s.layer===67?[1,1]:[4,2]}});
      if(!map.getLayer(s.id+'-outline')) throw Error('Layer unavailable');
    }
  } catch(e) {
    for(const id of ids) {if(map.getLayer(id+'-outline'))map.removeLayer(id+'-outline'); if(map.getSource(id))map.removeSource(id);}
    throw e;
  }
  return ids;
}
