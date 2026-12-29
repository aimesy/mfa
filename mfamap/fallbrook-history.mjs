// Official provider-linked 2019 ArcGIS snapshot; not a current boundary.
export const SOURCES = Object.freeze([
  Object.freeze({id:'fallbrook-2019-district',sha:'b0e85a432157f36a0a865b5c9e94b36c858a896d3e9582d4bd2d6d299b767f2e',layer:73,kind:'historical district extent',color:'#20658d'}),
  Object.freeze({id:'fallbrook-2019-sewer',sha:'1088eb8a6293abc0b3eaf0214c3e07672df0238f1bd1731d90c85f856c59d50f',layer:67,kind:'historical sewer district extent',color:'#a76525'}),
]);
export const BOUNDS = [[-117.397557262002,33.314574541871],[-117.178447364972,33.4700502901083]];
const reviewed = new WeakSet();
export async function verifyFallbrook(bytes) {
  const entries = await Promise.all(SOURCES.map(async (s,i) => {
    const raw=bytes[i];
    if (!(raw instanceof Uint8Array)) throw Error('Require exact source bytes');
    const hex=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',raw)),x=>x.toString(16).padStart(2,'0')).join('');
    if (hex!==s.sha) throw Error('Unreviewed source revision');
    const d=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));
    if(d.type!=='FeatureCollection'||d.features?.length!==1||d.features[0].properties?.OBJECTID!==1||
       d.features[0].geometry?.type!==(i?'MultiPolygon':'Polygon')) throw Error('Unexpected district identity');
    return {source:s,data:{type:'FeatureCollection',features:[{type:'Feature',geometry:d.features[0].geometry,properties:{kind:s.kind}}]}};
  }));
  reviewed.add(entries); return entries;
}
export function registerFallbrook(map, entries) {
  if (!reviewed.has(entries)) throw Error('Require verified historical layers');
  const ids=entries.map(e=>e.source.id);
  if(ids.some(id=>map.getSource(id)||map.getLayer(id+'-outline'))) throw Error('Historical layer already registered');
  try {
    for(const {source:s,data} of entries) {
      map.addSource(s.id,{type:'geojson',data});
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
