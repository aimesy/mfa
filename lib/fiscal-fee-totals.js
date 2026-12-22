// Collection subtotals are not statewide totals, balances, or permit charges.
import { el, svg } from "./dom.js";
import { choiceBoxButton } from "./filter-box.js";
import { fmtFy, fmtInt, entityTypeLabel, basisLabel, grossNetLabel, scopeLabel, statsPeriodKind } from "./model.js";
import { comparableCollectionRows } from "./fee-summary.js";

const USD = new Intl.NumberFormat("en-US", {style:"currency", currency:"USD"});
const SHORT = new Intl.NumberFormat("en-US", {style:"currency", currency:"USD", notation:"compact", maximumFractionDigits:1});
const money = cents => Number.isSafeInteger(cents) ? USD.format(cents / 100) : "Not available";
const normalize = value => String(value ?? "").trim().toLowerCase().replace(/\s+/g," ");
const entity = f => f.entity || f.primary?.receiving_entity || "";
const PROGRAM = f => {
  const key=f.fee?.id;
  const prefix=entity(f)+"\n";
  return typeof key==="string"&&key.startsWith(prefix)&&f.fee.names?.includes(f.program)
    ? normalize(key.slice(prefix.length)) : normalize(f.program);
};
const YEAR = f => statsPeriodKind(f.fy) === "fiscal";
const collection = f => f.primary?.measure === "total_fees_collected";
const unique = rows => [...new Set(rows)];
const moneySum = values => {
  // Work in integer cents, including signed net figures. Never coerce missing to 0.
  const sum = values.reduce((n,v) => n + BigInt(v), 0n);
  return values.length && sum <= BigInt(Number.MAX_SAFE_INTEGER) && sum >= BigInt(Number.MIN_SAFE_INTEGER) ? Number(sum) : null;
};
const priorFY = fy => {
  const year = Number(fy.slice(0,4));
  return (year-1) + "-" + String(year % 100).padStart(2,"0");
};
const defaultIssuer = f => {
  let name = normalize(entity(f));
  const p = f.primary || {};
  const kind = normalize(p.entity_type);
  if (/^(city|town|county|city_and_county|incorporated_city_or_town)$/.test(kind)) {
    name = name.replace(/^(city and county|city|town|county) of /,"").replace(/ (city|town|county)$/,"");
  }
  return JSON.stringify([name, kind, normalize(p.county)]);
};
function cohorts(r) {
  const p = r.f.primary || {};
  return [normalize(p.entity_type), r.basisRaw, r.grossRaw, normalize(p.land_use_scope)];
}
function cohortLabel([type, basis, gross, scope]) {
  return [entityTypeLabel(type)||"Entity type not recorded",basis==="not_stated"?"Basis not stated":basisLabel(basis),gross==="not_stated"?"Gross/net not stated":grossNetLabel(gross),scopeLabel(scope)].join(" · ");
}
function hasOfficialSource(f) {
  const p=f.primary||{};
  const official=/^https?:\/\/[^/\s]+/i.test(String(p.official_source_url || "").trim());
  const archived=/^[a-f0-9]{64}$/i.test(p.source_sha256||"")&&Boolean(p.source_id&&p.source_pdf);
  return (official||archived)
    && !/^(?:draft(?:_| |$)|pra_(?:ledger|permit))/i.test(String(p.publication_type || ""))
    && !/component|secondary|restatement/i.test(String(p.measure_role || ""));
}
function isNumericZero(f){
  return /^\(?\s*\$?\s*0(?:\.0{1,2})?\s*\)?$/.test(String(f.primary?.source_value_text||"").trim());
}

// One actual amount for each exact fee series per fiscal year. Same-issuer
// programs admitted as distinct by the source stay distinct. Editorially
// verified renamings share the same canonical identity across years. Broader
// totals are never added and can block an estimate when their overlap is unclear.
export function fiscalFeeTotals(figures, {
  reference = figures, priorFigures = figures, years = [],
  blocksEstimate = () => true, issuerKey = defaultIssuer,
} = {}) {
  const displayYears = unique(years.filter(fy => statsPeriodKind(fy) === "fiscal")).sort();
  const yearSet=new Set(displayYears);
  const feeYear=(f,fy=f.fy)=>JSON.stringify([issuerKey(f),PROGRAM(f),fy]);
  const issuerYear=(f,fy=f.fy)=>JSON.stringify([issuerKey(f),fy]);
  const allFeeYears=new Set(), counts=new Map(), broad=new Set();
  for(const f of reference){
    if(!YEAR(f)||!entity(f)) continue;
    const p=f.primary||{};
    const anyCollection=collection(f)||f.rows?.some(r=>r.measure==="total_fees_collected");
    const related=/^(?:total_revenue|net_fees_collected|gross_fees_collected|fee_collections|no_applicable_fees)$/.test(p.measure||"");
    if(!anyCollection&&!related)continue;
    const key=feeYear(f);
    allFeeYears.add(key);
    if(anyCollection)counts.set(key,(counts.get(key)||0)+1);
    if(!PROGRAM(f)||/\b(?:all fees|citywide|countywide|grand total|combined|total (?:impact|development impact|mitigation|fees collected|collections))\b/.test(normalize(f.program)))
      broad.add(issuerYear(f));
  }
  const admissible=comparableCollectionRows(reference,reference,{keepUnstated:true}).rows
    .filter(r=>hasOfficialSource(r.f)&&(r.cents!==0||isNumericZero(r.f))&&counts.get(feeYear(r.f))===1);
  const maxYear=unique(admissible.map(r=>r.f.fy)).sort().at(-1)||"";
  const actual=new Set(admissible.map(r=>r.f));
  const observed = new Set(figures);
  const donors = new Set(priorFigures);
  const groups=new Map(), totals=new Map();
  const add=(r,fy,estimated)=>{
    const ident=cohorts(r), id=JSON.stringify(ident);
    if(!groups.has(id)) groups.set(id,{id,label:cohortLabel(ident),detail:ident.map(x=>x||"not recorded").join(" / ")});
    const key=JSON.stringify([fy,id]);
    if(!totals.has(key)) totals.set(key,{fy,id,reported:[],estimates:[],feeKeys:new Set()});
    const q=totals.get(key), fee=feeYear(r.f,fy);
    if(q.feeKeys.has(fee)) return;
    q.feeKeys.add(fee);
    (estimated?q.estimates:q.reported).push(r.cents);
  };
  let excluded=0;
  for(const f of figures) if(collection(f)&&YEAR(f)&&yearSet.has(f.fy)&&!actual.has(f)) excluded++;
  for(const r of admissible){
    if(observed.has(r.f)&&yearSet.has(r.f.fy)) add(r,r.f.fy,false);
  }
  for(const fy of displayYears) {
    if(!maxYear||fy>maxYear) continue; // No extrapolation beyond verified release years.
    const from=priorFY(fy);
    for(const r of admissible){
      const f=r.f;
      if(f.fy!==from||!r.known||!donors.has(f)||!PROGRAM(f)||blocksEstimate(f,fy)) continue;
      if(allFeeYears.has(feeYear(f,fy))||broad.has(issuerYear(f,fy))) continue; // Includes hidden $0 and incompatible readings.
      add(r,fy,true); // Donors are actually reported; estimates never become donors.
    }
  }
  const series=[...groups.values()].map(g=>({...g,values:displayYears.map(fy=>{
    const slot=totals.get(JSON.stringify([fy,g.id]));
    const reported=slot?.reported||[], estimates=slot?.estimates||[];
    return {fy,reported:moneySum(reported),estimated:moneySum(estimates), combined:moneySum([...reported,...estimates]),
      reportedCount:reported.length, imputedCount:estimates.length};
  })}));
  const labels=new Map();
  for(const r of series)labels.set(r.label,(labels.get(r.label)||0)+1);
  for(const r of series)if(labels.get(r.label)>1)r.displayLabel=r.label+" ["+r.detail+"]";
  const recent=s=>s.values.at(-1)?.reportedCount||0;
  series.sort((a,b)=>Number(b.label.startsWith("City ·"))-Number(a.label.startsWith("City ·"))
    || Number(recent(b)>0)-Number(recent(a)>0)
    || b.values.filter(v=>v.reportedCount>0).length-a.values.filter(v=>v.reportedCount>0).length
    || recent(b)-recent(a)||a.label.localeCompare(b.label)||a.id.localeCompare(b.id));

  return {years:displayYears, series, excluded};
}

function chartFor(series) {
  const values=series.values, W=670,H=176,L=85,R=20,T=14,B=34, usable=W-L-R;
  const numbers=values.flatMap(v=>[v.reported,v.combined]).filter(Number.isSafeInteger);
  if(!numbers.length) return el("p",{class:"muted",text:"No comparable dollar amounts to chart."});
  const lo=numbers.reduce((a,b)=>Math.min(a,b),0), hi=numbers.reduce((a,b)=>Math.max(a,b),0);
  const low=lo===hi ? lo-100 : lo, high=lo===hi ? hi+100 : hi;
  const x=i=>values.length===1 ? L+usable/2 : L+usable*i/(values.length-1);
  const y=c=>T+(H-T-B)*(high-c)/(high-low);
  const display=svg("svg",{class:"fiscal-fee-chart",viewBox:[0,0,W,H].join(" "),role:"img",
    "aria-label":"Reported fee dollars (solid) and reported plus one-year estimates (dotted). Exact dollars are shown in the table."});
  for(const g of [low,(low+high)/2,high]){
    display.append(svg("line",{class:"fiscal-rule",x1:L,y1:y(g),x2:W-R,y2:y(g)}),
      svg("text",{x:L-6,y:y(g)+3,"text-anchor":"end",text:SHORT.format(g/100)}));
  }
  const isAdjacent=(a,b)=>Number(b.fy.slice(0,4))-Number(a.fy.slice(0,4))===1;
  function point(v,i,key,cls){
    const value=v[key];
    if(!Number.isSafeInteger(value))return;
    const prev=values[i-1];
    if(prev&&isAdjacent(prev,v)&&Number.isSafeInteger(prev[key])&&(key==="reported"||prev.imputedCount||v.imputedCount))
      display.append(svg("line",{class:cls,x1:x(i-1),x2:x(i),y1:y(prev[key]),y2:y(value)}));
    if(key==="reported"||v.imputedCount)
      display.append(svg("circle",{class:cls,cx:x(i),cy:y(value),r:key==="reported"?3:4}));
  }
  for(let i=0;i<values.length;i++) point(values[i],i,"reported","fiscal-reported");
  for(let i=0;i<values.length;i++) {
    point(values[i],i,"combined","fiscal-estimate");
    if(values.length<=8||i%Math.ceil(values.length/7)===0||i===values.length-1)
      display.append(svg("text",{x:x(i),y:H-8,"text-anchor":"middle",text:fmtFy(values[i].fy)}));
  }
  return display;
}

const cell=(val)=>el("td",{class:"num",text:Number.isSafeInteger(val)?money(val):"—"});
let chartScope="";
const ESTIMATE_STATUS = {
  checking:"Checking documented reporting gaps.",
  unavailable:"Estimate checks unavailable; reported totals are unaffected.",
  filtered:"Estimates are off for source and arithmetic filters.",
};
export function renderFiscalFeeTotals(totals,{estimateStatus="checked"}={}) {
  const chart=el("div",{class:"fiscal-chart-slot"});
  const tableSlot=el("div",{class:"table-scroll"});
  let scope=totals.series.some(s=>s.id===chartScope)?chartScope:totals.series[0]?.id;
  const chooser=totals.series.length?choiceBoxButton({
    key:"stats-reporting-scope",label:"Reporting scope",
    options:totals.series.map(s=>({value:s.id,label:s.displayLabel||s.label})),
    get:()=>scope,apply:value=>{scope=value;draw();},
  }):null;
  const note=el("p",{class:"muted",text:"Solid: reported collections. Dotted: reported plus one year carried from the same fee series. Which fees contribute can vary by year."});
  const status=el("p",{class:"muted",role:"status"});
  const headers=["Fiscal year","Reported","Estimated added","Reported + estimate","Estimates"];
  function draw(){
    const active=totals.series.find(s=>s.id===scope);
    if(active)chartScope=active.id;
    status.textContent=ESTIMATE_STATUS[estimateStatus] || (active
      ? active.values.some(v=>v.imputedCount)
        ? "A dash is missing or not estimated, not a reported zero."
        : "No missing amounts qualify for an estimate in this scope."
      : "");
    status.hidden=!status.textContent;
    const byYear=new Map((active?.values||[]).map(r=>[r.fy,r]));
    const rows=[...totals.years].reverse().map(fy=>{
      const v=byYear.get(fy);
      return el("tr",{},el("th",{scope:"row",text:fmtFy(fy)}),
        v?.reportedCount?cell(v.reported):el("td",{class:"num",text:"Not available"}),
        cell(v?.estimated),cell(v?.combined),el("td",{class:"num",text:v?.imputedCount?fmtInt(v.imputedCount):"—"}));
    });
    tableSlot.replaceChildren(rows.length?el("table",{class:"grid","aria-label":"Fee collection totals by fiscal year"},
      el("thead",{},el("tr",{},headers.map((text,i)=>el("th",{scope:"col",class:i>0?"num":undefined,text: text})))),el("tbody",{},rows))
      :el("p",{class:"muted",text:"No fiscal years match these filters. Calendar and other periods are shown separately below."}));
    if(active)chart.replaceChildren(chartFor(active));
  }
  draw();
  return el("section",{class:"stats-block fiscal-fee-totals"},
    el("h2",{class:"section-label",text:"Fee collection totals by fiscal year"}),
    chooser?el("div",{class:"filter-bar stats-controls"},chooser):null,tableSlot,
    el("p",{class:"muted",text:"Reported subtotals for the selected scope, not statewide totals. Each distinct fee series counts at most once per year. Do not add scopes together. Balance, interest and permit assessments are excluded."}),
    status,
    el("p",{class:"muted",text:fmtInt(totals.excluded)+" collection figures did not meet the subtotal rules."}),
    totals.series.length?el("div",{class:"fiscal-chart-wrap"},note,chart):null);
}
