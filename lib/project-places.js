// Compare only documented county and existing legislative district mappings.
// Whole-agency overlaps are not parcel-level fee liability.
import { legislativeLabel } from "./districts.js";
export function areaName(key) {
  if (key.startsWith("county/")) return key.slice(7)+" County";
  return legislativeLabel(key);
}
export function geography(p,ctx) {
  const districts=ctx.districtsFor?.(p.name,{county:p.county,type:p.type});
  const chamber=k=>(districts?.[k] || []).map(d=>k+"/"+(d.n??d));
  const ad=chamber("ad"), sd=chamber("sd");
  return {...p,ad,sd,areas:[...(p.county?["county/"+p.county]:[]),...ad,...sd]};
}
