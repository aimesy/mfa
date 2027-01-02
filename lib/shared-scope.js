// Translate the same evidence concepts between tab-specific URL/row models.
// Never translate an accounting basis into a charge unit, or annual report
// totals into permit amounts. Unsupported selections stay visible and saved.
import { NONE, splitChoice } from "./model.js";
import { scheduleEntityClass } from "./schedules.js";

const figureAxes = {
  jurisdiction: ["entity", "filters.entity"], type: ["type", "filters.type"],
  county: ["county","filters.county"], fy: ["fy","filters.fy"],
  category: ["cat","filters.cat"], scope: ["scope","filters.scope"],
};
export const AXIS_NAMES = new Map([
  ["jurisdiction","Jurisdiction"], ["type","Entity type"], ["county","County"],
  ["fy","Fiscal year"], ["category","Fee category"], ["scope","Land use"],
]);
export const TAB_AXES = {
  figures: figureAxes, stats: figureAxes, districts: figureAxes,
  entities: { jurisdiction:["eagency","eagency"], type:["etype","etype"], county:["ecounty","ecounty"], fy:["efy","efy"], category:["ecat","ecat"], scope:["escope","escope"] },
  fees: { jurisdiction:["fentity","fentity"], type:["ftype","ftype"], county:["fcounty","fcounty"], fy:["ffy","ffy"], category:["fcat","fcat"], scope:["fscope","fscope"] },
  sources: { jurisdiction:["sentity","sentity"], type:["sagencytype","sagencytype"], county:["scounty","scounty"], fy:["sfigurefy","sfigurefy"], category:["scat","scat"], scope:["sscope","sscope"] },
  coverage: { jurisdiction:["cagency","cagency"], type:["ctype","coverage_type"], county:["ccounty","ccounty"] },
  funds: { jurisdiction:["faentity","faentity"], type:["fatype","fatype"], county:["facounty","facounty"], fy:["fafy","fafy"] },
  schedules: {
    jurisdiction:["scagencies","sc.agencies"], type:["scentity","sc.entity"], county:["sccounty","sc.county"],
    fy:["scfy","sc.fy"], category:["sccategory","sc.category"], scope:["scscope","sc.scope"],
  },
  permits: { type:["ptype","permits.type"], county:["pcounty","permits.county"], fy:["pfy","permits.fy"] },
};

const treeViews = new Set(["schedules","coverage"]);
const classes = new Set(["municipal","school","special","other"]);
const unique = parts => [...new Set(parts.filter(Boolean))].join("|");
const owned = (obj,key) => Object.prototype.hasOwnProperty.call(obj,key);
const field = (state,path) => {
  const [a,b] = path.split(".");
  return b ? state[a]?.[b] : state[a];
};
function writeField(state, path, value) {
  const [a,b] = path.split(".");
  if (b && state[a]) state[a][b]=value;
  else if (!b) state[a]=value;
}
function readType(state, path) {
  if (path === "coverage_type") {
    const [whole,part]=[splitChoice(state.ccls),splitChoice(state.ctype)];
    if (part.some(v=>!v.includes(":"))) {
      const narrowed=part.flatMap(t=>t.includes(":")?[t]:!whole.length||whole.includes(scheduleEntityClass(t))
        ?[scheduleEntityClass(t)+":"+t]:[]);
      return unique(narrowed);
    }
    return unique([...whole,...part]);
  }
  return field(state,path);
}
function nativeType(raw, view, types) {
  const parts=splitChoice(raw);
  if (treeViews.has(view)) return unique(parts.map(t=>classes.has(t)||t.includes(":")?t:scheduleEntityClass(t)+":"+t));
  // Native lists can express a set of subtypes, but not a class as one token.
  // Preserve the original class in shared state while projecting it here.
  return unique(parts.flatMap(t=>classes.has(t)?types.filter(type=>scheduleEntityClass(type)===t):[t.includes(":")?t.split(":")[1]:t]));
}
function normal(axis, value) {
  return unique(splitChoice(value).map(v=>v.trim()).filter(v=>v.length<=300&&(
    axis==="fy"?v===NONE||/^\d{4}(?:-\d{2})?$/.test(v):axis==="type"?/^(?:(?:municipal|school|special|other):)?[^:|\x00-\x1f\x7f]+$/.test(v):true
  )).slice(0,120));
}
export function decodeSharedScope(params) {
  return Object.fromEntries([...AXIS_NAMES].map(([axis])=>[axis,normal(axis,params.get("shared_"+axis))]));
}
export function putSharedScope(scope, put) {
  for(const [axis] of AXIS_NAMES) if(scope[axis]) put("shared_"+axis, scope[axis]);
}
function nativePeriods(raw,view) {
  return unique(splitChoice(raw).filter(k=>{
    if(view==="permits" || view==="funds")return /^\d{4}-\d{2}$/.test(k);
    if(view==="schedules")return k===NONE||/^\d{4}-\d{2}$/.test(k);
    return true;
  }));
}
export function captureSharedScope(view, state, before, {types=[],axes=TAB_AXES}={}) {
  const result={...before};
  for(const [axis,[,path]] of Object.entries(axes[view]||{})) {
    const active=normal(axis, axis==="type"?readType(state,path):field(state,path));
    if(axis==="type" && result.type && nativeType(result.type,view,types)===active) continue;
    if(axis==="fy" && result.fy && nativePeriods(result.fy,view)===active) continue;
    result[axis]=active;
  }
  return result;
}
export function applySharedScope(view, state, scope, {types=[],axes=TAB_AXES,params=null}={}) {
  for(const [axis,[param,path]] of Object.entries(axes[view]||{})) {
    if(!owned(scope,axis)||params?.has(param)||(path==="coverage_type"&&params?.has("ccls")))continue;
    let next=scope[axis];
    if(axis==="type")next=nativeType(next,view,types);
    if(axis==="fy")next=nativePeriods(next,view);
    if(path==="coverage_type"){
      const parts=splitChoice(next);
      state.ccls=unique(parts.filter(k=>classes.has(k)));
      state.ctype=unique(parts.filter(k=>!classes.has(k)));
    } else writeField(state,path,next);
  }
}
export function unsupportedSharedScope(view, scope, axes=TAB_AXES) {
  const unavailable=[...AXIS_NAMES].filter(([k])=>scope[k]&&!owned(axes[view]||{},k));
  if(scope.fy && owned(axes[view]||{},"fy") && nativePeriods(scope.fy,view)!==scope.fy)
    unavailable.push(["fy","Calendar-year or undated periods"]);
  return unavailable;
}

export function dropUnavailableSharedScope(view, scope, axes=TAB_AXES) {
  const next={...scope};
  for(const [axis] of unsupportedSharedScope(view,next,axes)) {
    if(axis==="fy" && owned(axes[view]||{},"fy"))next.fy=nativePeriods(next.fy,view);
    else delete next[axis];
  }
  return next;
}
