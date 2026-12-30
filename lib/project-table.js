import { el } from "./dom.js";
import { NONE, splitChoice, fmtFy } from "./model.js";
import { categoryLabel } from "./taxonomy.js";
import { EXAMPLES } from "./schedule-examples.js";
import { choiceBoxButton, facetOptions } from "./filter-box.js";
import { BASIS, ISSUERS, describe, priceProjects, projectBenchmarks, sortProjects, countyAllowed, eligibleSubtotal } from "./project-analysis.js";
import { geography, areaName } from "./project-places.js";
import { usd, multiple, unitName, toUnit, projectGraphic, saveTable, savePng, saveSvg } from "./project-graphic.js";

const keys = ["model","unit","area","stat","match","peer","display","sort","dir","visible","columns","issuer","basis","county",
  "agency","complete","fresh","ad","sd","min","max","metric","chart","show","group","by","order","groups"];
export const PROJECT_DEFAULTS = Object.fromEntries(keys.map(k=>["p"+k,""]));
const short = v => v.length<=300 && !/[\x00-\x1f\x7f]/.test(v);
const oneOf = codes => v=>codes.includes(v);
const district = v => /^(?:ad\/(?:[1-9]|[1-7]\d|80)|sd\/(?:[1-9]|[1-3]\d|40))$/.test(v);
export const PROJECT_PARTS = {
  pagency:short, pcounty:short, pissuer:oneOf(Object.keys(ISSUERS)), pbasis:oneOf(Object.keys(BASIS)),
  pcomplete:oneOf(["complete","partial"]), pfresh:oneOf(["current","other","ended","unknown"]),
  pad:v=>v===NONE || (v.startsWith("ad/") && district(v)),
  psd:v=>v===NONE || (v.startsWith("sd/") && district(v)),
  ppeer:v=>district(v) || (v.startsWith("county/")&&short(v)),
  pcolumns:v=>/^[a-zA-Z]{1,30}$/.test(v),
};
const periods = { current:"Dated this period", other:"Other or undated", ended:"Published end date passed", unknown:"Current-rate evidence unavailable" };
const areas = { state:"Statewide", county:"Countywide", custom:"Choose geography", visible:"Filtered agencies" };
const matches = { all:"All eligible", categories:"Same fee categories" };
const measures = { amount:"Fee & range", multiple:"Multiple of benchmark", difference:"Dollar difference" };
const labelOf = pairs => Object.entries(pairs).map(([value,label])=>({value,label}));
const sequence = x=>[...new Set(x.filter(Boolean))];
const desc = list=>list.join(" · ");
const word = v=>v===NONE?"Not mapped":v;
const btn=(text,onclick,props={})=>el("button",{type:"button",class:"btn",text,onclick,...props});
const listOf = x => Array.isArray(x) ? x : [x];
// Use the same finite decimal grammar for URL bounds and the number inputs.
// An HTML number input alone accepts exponents and more digits than we persist.
export const parseProjectBound = s => /^-?(?:\d{1,12}(?:\.\d{0,6})?|\.\d{1,6})$/.test(s) ? Number(s) : null;
const choose = (labels,v,fallback)=>Object.hasOwn(labels,v)?v:fallback;
const completeName = p => p.complete ? (p.townhomeScope ? "Complete in priced scenario" : "Complete in scope") : p.reduced ? "Selected fees" : "Partial";
const sourceNote = (p) => [p.townhomeScope,p.example.scenario,...p.example.notIncluded].filter(Boolean).join(" ");
const rounded = n=>n==null?null:Number(n.toFixed(8));
const cash = n => n==null ? "" : rounded(n/100);

export function projectColumns(v) {
  const name=k=>areaName(k);
  const statLabel = (v.area==="custom" ? v.areaLabel : v.areaLabel.toLowerCase())+" "+v.statistic;
  const amount = (key,title,read,shown=true,always=false) =>
    ({key,title,read:p=>cash(toUnit(read(p),p,v.unit)),fmt:p=>usd(toUnit(read(p),p,v.unit)),num:true,shown,always});
  const text = (key,title,read,shown=false,filter) => ({key,title,read,shown,filter});
  const count = (key,title,read,shown=false) => ({key,title,read,num:true,shown});
  return [
    {...text("name","Jurisdiction",p=>p.name,true,"agency"), always:true},
    {...amount("price",(v.model?.id==="townhome" ? "Scenario fee" : "Fee") + (v.unit==="sqft" ? " / sq ft" : " / home"),p=>p.anchor,true,true),csvTitle:v.unit==="sqft" ? "Fee / sq ft" : "Fee / home"},
    ...(v.model?.id==="townhome" ? [{...text("townhomeClass","Townhome scope",p=>p.townhomeScope || "Classification not recorded",true),always:true}] : []),
    { ...count("ratio","× "+v.statistic,p=>p.ratio,true),fmt:p=>multiple(p.ratio),always:true },
    { ...text("comparison","Comparison",p=>p.ratio==null?p.reason:multiple(p.ratio)+" "+statLabel,v.measure==="multiple"), sort:p=>p.ratio },
    text("county","County",p=>p.county,true,"county"),
    text("issuer","Issuer",p=>ISSUERS[p.issuer],true,"issuer"),
    text("project","Sample project",p=>p.model.label),
    text("area","Comparison area",p=>v.area==="county" ? countyAllowed(p) ? p.county+" County" : "" : v.areaLabel,true),
    amount("benchmark",v.statistic==="mean"?"Benchmark mean":"Benchmark median",p=>p.benchmark,true,true),
    { ...count("n","Peer n",p=>p.peer.n,true),always:true },
    amount("delta","Difference",p=>p.difference,v.measure==="difference"),
    amount("low","Low",p=>p.low),amount("high","High",p=>p.high),
    text("basis","Price basis",p=>p.basis==="base" && p.issuer==="city"?"Citywide base":p.basis==="base" && p.issuer==="county"?"Countywide base":BASIS[p.basis],true,"basis"),
    text("coverage","Coverage",completeName,true,"complete"),
    text("fresh","Date evidence",p=>periods[p.freshness],true,"fresh"),
    text("years","Schedule FY",p=>p.periods.map(fmtFy).join(", ")),
    text("ad","Assembly districts",p=>p.ad.map(name).join(", "),false,"ad"),
    text("sd","Senate districts",p=>p.sd.map(name).join(", "),false,"sd"),
    amount("spread","Range width",p=>p.high-p.low,false),
    amount("median","Peer median",p=>p.peer.median,false),
    amount("mean","Peer mean",p=>p.peer.mean,false),
    amount("min","Peer low",p=>p.peer.min,false),amount("max","Peer high",p=>p.peer.max,false),
    count("partial","Partial peers",p=>p.peer.partial),count("older","Other dates",p=>p.peer.older),
    { ...count("change","% vs benchmark",p=>p.ratio==null?null:(p.ratio-1)*100), fmt:p=>p.ratio==null?"—":((p.ratio-1)*100).toFixed(1)+"%" },
    { ...count("sqft","$/sq ft",p=>cash(p.anchor/p.model.sqft)),fmt:p=>usd(p.anchor/p.model.sqft) },
    { ...count("home","$/home",p=>cash(p.anchor)),fmt:p=>usd(p.anchor) },
    count("floor","Home sq ft",p=>p.model.sqft),count("alternatives","Alternatives",p=>p.scenarios.length),
    count("components","Priced lines¹",p=>p.count),count("sources","Sources",p=>p.sources.length),
    text("category","Fee categories",p=>p.categories.map(categoryLabel).join(" · "),false,"category"),
    text("programs","Programs",p=>desc(p.programs)),
    text("notes","Assumptions & exclusions",sourceNote),
    text("source","Source ID & location",p=>sequence(p.rows.map(r=>r.source_id+" "+(r.source_native_locator || ("p. "+r.physical_pdf_page)))).join(" · ")),
  ];
}

function stateView(s, model) {
  const area=choose(areas,s.parea,"state");
  const unit=s.punit==="sqft" ? "sqft" : "home", statistic=s.pstat==="mean" ? "mean" : "median";
  const custom=splitChoice(s.ppeer);
  const areaLabel=area==="custom" ? (custom.map(k=>areaName(k)).join(" or ")||"Select a geography") : areas[area];
  return {model,unit,area,statistic,custom,areaLabel,match:choose(matches,s.pmatch,"categories"),measure:choose(measures,s.pdisplay,"amount")};
}
function facets(labelFor) {
  return {
    agency:["Agency",p=>p.name,word],
    county:["County",p=>p.county,word],
    issuer:["Issuer",p=>p.issuer,k=>ISSUERS[k]],
    basis:["Price basis",p=>p.basis,k=>BASIS[k]],
    complete:["Coverage",p=>p.complete?"complete":"partial",k=>k==="complete"?"Complete in scope":"Partial or selected"],
    fresh:["Date evidence",p=>p.freshness,k=>periods[k]],
    ad:["Assembly",p=>p.ad,labelFor],sd:["Senate",p=>p.sd,labelFor],
  };
}
const technical = new Set(["issuer","basis","complete","fresh"]);
const matching = (rows, fields, selected, skip="")=>rows.filter(p=>Object.entries(fields).every(([key,[,read]])=>{
  if (key===skip || !selected[key]?.length) return true;
  const values=listOf(read(p)).filter(Boolean);
  return (values.length?values:[NONE]).some(x=>selected[key].includes(x));
}));
function labelList(values, label) {
  return values.length ? values.map(v=>label(v)||word(v)).join(" or ") : "All";
}
const getAmount = (p,v) => usd(toUnit(p.anchor,p,v.unit));
export function priceDetails(p, ctx) {
  const details=el("details",{class:"project-components"},
    el("summary",{text:"View charges & sources"}));
  const fill=()=>{
    if (!details.open || details.children.length>1) return;
    const x=p.example;
    details.append(el("p",{text:x.scenario || "See each fee’s schedule and conditions."}));
    if (p.townhomeScope) details.append(el("p",{class:"muted",text:p.townhomeScope}));
    for (const s of p.scenarios) {
      const lines=el("tbody");
      for (const l of s.lines) {
        const r=l.rate;
        lines.append(el("tr",{}, el("td",{},el("b",{text:r.fee_program}),
          el("div",{class:"muted",text:l.how}),
          el("div",{class:"muted",text:desc([r.date_as_printed || r.effective_date,r.rate_status,"Source "+r.source_id].filter(Boolean))})),
          el("td",{class:"num",text:usd(l.cents)}),ctx.page(r)));
      }
      details.append(el("section",{},el("h5",{text:s.label+" · "+usd(s.cents)+" per home"}),
        el("div",{class:"table-scroll"},el("table",{class:"grid project-lines"},
          el("thead",{},el("tr",{},["Fee and calculation","Amount","Page"].map(t=>el("th",{text:t,scope:"col"})))),lines))));
    }
    const omissions=sequence([...x.notIncluded,...x.lines.filter(l=>l.amount==null).map(l=>l.program+(l.note?" · "+l.note:""))]);
    if (omissions.length) details.append(el("b",{text:"Outside the subtotal"}),el("ul",{},omissions.map(text=>el("li",{text}))));
  };
  details.ontoggle=fill;
  return details;
}

function makeGrid(rows,columns,v,ctx,boxes,apply) {
  const headers=columns.map(c=>{
    const active=v.sort===c.key, next=active?(v.dir==="asc"?"desc":"asc"):(c.num?"desc":"asc");
    return el("th",{scope:"col",class:["sortable",active?"sort-"+v.dir:"",c.num?"num":"",c.key==="name"?"project-pin":""].join(" "),
      "aria-sort":active ? (v.dir==="desc"?"descending":"ascending"):"none"},
      el("span",{class:"col-head"},
        el("button",{class:"th-btn",type:"button",title:"Sort by "+c.title,dataset:{projectSort:c.key},
          onclick:()=>apply({sort:c.key,dir:next},"[data-project-sort='"+c.key+"']")},
          el("span",{class:"col-label",text:c.title})),
        boxes[c.filter] && ctx.colFilterButton ? ctx.colFilterButton(boxes[c.filter]) : null,
        c.num?btn("⌄",()=>apply({metric:c.key, min:v.metric===c.key?v.min:"",max:v.metric===c.key?v.max:""},"#project-min"),
          {class:"col-filter-btn"+(v.metric===c.key && (v.min||v.max)?" on":""),title:"Filter "+c.title,"aria-label":"Filter "+c.title}):null));
  });
  const body = el("tbody");
  const expanded = new Set();
  for (const p of rows) {
    const tr=el("tr",{"data-agency":p.name});
    const detail=el("tr",{class:"project-evidence",hidden:true});
    const reveal=btn("＋",e=>{
      const open = !expanded.has(p);
      if (open) {
        expanded.add(p);
        if (!detail.children.length) {
          const breakdown=priceDetails(p,ctx);
          const peerList=el("details",{},el("summary",{text:"See benchmark agencies ("+p.peer.n+")"}),
            el("p",{class:"muted",text:"One value per agency. The selected agency is included if it belongs to this sample."}),
            el("ul",{class:"project-peer-list"},sortProjects(p.peer.members,q=>q.anchor,"asc").map(q=>el("li",{},
              ctx.agencyLink(q.name)," · "+getAmount(q,v)+" · "+completeName(q)))));
          detail.append(el("td",{colspan:columns.length},
            el("div",{class:"project-breakdown"},
              el("b",{text:p.name+" · "+p.model.label+" · "+getAmount(p,v)+" "+unitName(v.unit)}),
              el("div",{text:p.low!==p.high ?
                "Midpoint of "+usd(toUnit(p.low,p,v.unit))+" and "+usd(toUnit(p.high,p,v.unit))+". This midpoint may differ from every individual location." :
                p.basis==="range"?"All included alternatives have the same subtotal.":BASIS[p.basis]}),
              p.reason ? el("div",{text:p.reason}):null,breakdown,peerList)));
          breakdown.open = true; breakdown.ontoggle();
        }
      } else expanded.delete(p);
      detail.hidden = !open;
      e.currentTarget.setAttribute("aria-expanded",String(open));
      e.currentTarget.textContent=open?"−":"＋";
    },{class:"project-expand",title:"Inspect sources, calculations and peers","aria-label":"Charges and comparison for "+p.name,"aria-expanded":"false"});
    for (const c of columns) {
      let value=c.fmt ? c.fmt(p) : c.read(p);
      if (c.key==="name") value=el("span",{class:"project-name"},reveal,ctx.agencyLink(p.name));
      if (c.key==="price" && p.townhomeScope) value=el("div",{},value,el("div",{class:"muted",text:"Scenario only"}));
      const hint=c.key==="ratio" ? p.reason || multiple(p.ratio)+" "+v.areaLabel+" "+v.statistic : "";
      tr.append(el("td",{class:[c.num?"num":"",c.key==="name"?"project-pin":"","project-"+c.key].join(" "),title:hint || null},
        value==null || value===""?"—":value));
    }
    body.append(tr,detail);
  }
  if (!rows.length) body.append(el("tr",{},el("td",{colspan:columns.length,text:"No supported estimate matches these settings. A missing project has no price, even when the agency has printed rates."})));
  const foot=el("tfoot");
  const amounts=columns.filter(c=>["price","low","high","spread","home","sqft"].includes(c.key));
  for (const issuer of sequence(rows.map(p=>p.issuer))) {
    const members=rows.filter(p=>p.issuer===issuer);
    const stats=new Map(amounts.map(c=>[c.key,describe(members.map(p=>c.key==="low"?p.low:c.key==="high"?p.high:c.key==="spread"?p.high-p.low:p.anchor))]));
    for (const which of ["median","mean"]) {
      foot.append(el("tr",{},columns.map(c=>{
        const summary=stats.get(c.key);
        const value=summary ? usd(toUnit(summary[which],members[0],c.key==="home"?"home":c.key==="sqft"?"sqft":v.unit)) :
          c.key==="name" ? "Shown · "+ISSUERS[issuer]+" "+which+" (n = "+members.length+")" : "";
        return el(c.key==="name"?"th":"td",{scope:c.key==="name"?"row":null,class:c.key==="name"?"project-pin":c.num?"num":"",text:value});
      })));
    }
  }
  return el("div",{class:"table-scroll project-scroll",tabindex:"0",role:"region","aria-label":"Sample project comparison"},
    el("table",{class:"grid project-grid","aria-label":"Sample projects, "+v.model.label+", "+unitName(v.unit)},
      el("thead",{},el("tr",{},headers)),body,foot));
}
function columnPicker(columns,shown,apply) {
  const picked=new Set(shown.map(c=>c.key));
  const menu=el("details",{class:"project-picker"},
    el("summary",{class:"btn",text:"Columns ("+shown.length+")"}),
    el("div",{class:"project-menu"},
      columns.map(c=>el("label",{class:"cf-row"},
        el("input",{type:"checkbox",disabled:c.always,checked:picked.has(c.key),onchange:e=>{
          if(e.currentTarget.checked)picked.add(c.key);else picked.delete(c.key);
        }}),c.title)),
      el("div",{class:"project-actions"},
        btn("Apply columns",()=>apply({columns:[...picked].join("|")})),
        btn("Reset columns",()=>apply({columns:""})))));
  return menu;
}
function numericFilter(v,columns,apply) {
  const metric=columns.find(c=>c.key===v.metric);
  const nums=columns.filter(c=>c.num);
  const fields={};
  function submit(){
    for (const f of Object.values(fields)) {
      f.setCustomValidity(f.value && parseProjectBound(f.value) === null ?
        "Enter a decimal with up to 12 whole and 6 fractional digits." : "");
    }
    if (Object.values(fields).every(f=>f.reportValidity())) apply({min:fields.min.value,max:fields.max.value});
  }
  const control=(key,title)=>{
    fields[key]=el("input",{type:"number",id:"project-"+key,value:v[key],step:"any",placeholder:title,
      "aria-label":title+" "+metric.title,oninput:e=>e.currentTarget.setCustomValidity(""),
      onkeydown:e=>{if(e.key==="Enter")submit();}});
    return fields[key];
  };
  return el("div",{class:"project-numeric"},
    choiceBoxButton({key:"scpmetric",label:"Filter",get:()=>v.metric,apply:metric=>apply({metric,min:"",max:""}),
      options:nums.map(c=>({label:c.title,value:c.key}))}),
    control("min","Minimum"),el("span",{text:"to"}),control("max","Maximum"),btn("Apply",submit),
    v.min || v.max?btn("Clear bounds",()=>apply({min:"",max:""})):null);
}
function exportsPanel(rows,cols,v) {
  const stem=["mfa",v.model.id,v.area,v.statistic,v.measure,v.unit].join("-");
  const note=el("span",{class:"muted",role:"status"});
  const holder=el("div",{class:"project-graphic-scroll",tabindex:0,role:"region","aria-label":"Comparison chart"});
  let chart=null;
  const draw=()=>{
    if (!chart) {chart=projectGraphic(rows,v);holder.append(chart);}
    return chart;
  };
  const extra = p => [v.model.label,v.model.spec,unitName(v.unit),v.statistic,v.areaLabel,v.filters,v.source,
    completeName(p),periods[p.freshness],p.reason,sourceNote(p)];
  const columnLabels = ["Model","Model assumptions","Unit","Benchmark statistic","Geographic scope","Filters","Data release",
    "Estimate scope","Schedule period evidence","Comparison caveat","Project assumptions and exclusions"];
  const saveData = () => saveTable(stem,
    rows.map(p=>[...cols.map(c=>{const n=c.read(p);return typeof n==="number"?rounded(n):n;}),...extra(p)]),
    [...cols.map(c=>c.csvTitle || c.title),...columnLabels]);
  const saveLines = () => saveTable(stem+"-charges",
    rows.flatMap(p=>p.scenarios.flatMap(s=>s.lines.map(l=>{
      const r=l.rate;
      return [p.name,p.county,s.label,cash(s.cents),r.fee_program,cash(l.cents),l.how,r.rate_as_printed,r.unit_as_printed,
        r.rate_status,r.date_as_printed,r.schedule_row_id,r.source_id,r.physical_pdf_page,r.source_format || "",r.source_native_locator || "",ctxPublisherLink(r,v),...extra(p)];
    }))),["Agency","County","Alternative","Subtotal per home","Program","Charge per home","Calculation","Rate as printed",
      "Unit as printed","Status","Date as printed","Row ID","Source","Source page","Source format","Native coordinate","Publisher",...columnLabels]);
  const savePeers=()=>{
    const groups=new Map();
    for (const p of rows) {
      const key=[ISSUERS[p.issuer],v.area==="county"?p.county+" County":v.areaLabel,
        v.match==="categories"?p.categories.map(categoryLabel).join(", "):""].filter(Boolean).join(" · ");
      if(!groups.has(key))groups.set(key,p);
    }
    saveTable(stem+"-benchmarks",[...groups].flatMap(([label,p])=>p.peer.members.map(m=>[
      label,m.name,m.county,cash(toUnit(m.anchor,m,v.unit)),cash(toUnit(m.low,m,v.unit)),cash(toUnit(m.high,m,v.unit)),
      p.peer.n,cash(toUnit(p.peer.median,p,v.unit)),cash(toUnit(p.peer.mean,p,v.unit)),...extra(m)])),
      ["Sample","Agency","County","Fee","Low","High","n","Median","Mean",...columnLabels]);
  };
  const plot=el("details",{class:"project-plot",open:v.chart},
    el("summary",{text:"Chart · "+measures[v.measure]}),holder);
  plot.ontoggle=()=>{if (plot.open) draw(); v.onChart(plot.open);};
  if(v.chart) draw();
  return el("div",{class:"project-export"},
    el("div",{class:"project-actions"},btn("Export PNG",async e=>{
      const button=e.currentTarget;
      button.disabled=true;
      note.textContent="Preparing image…";
      try {await savePng(draw(),stem);note.textContent="PNG ready.";}
      catch {note.textContent="PNG could not be saved. Use SVG for a vector copy.";}
      finally {button.disabled=false;}
    }),btn("Export SVG",()=>saveSvg(draw(),stem)),btn("Table CSV",saveData),
    btn("Benchmarks CSV",savePeers),btn("Charges CSV",saveLines),note),plot);
}
function ctxPublisherLink(rate,v) {
  return v.publisher?.(rate) || "";
}

export function projectPanel(ctx) {
  const {examples, rates, current, today, selected, targets, scheduleFilters, nativeSources, currentEvidenceUnavailable, selection:s} = ctx;
  if (!examples.size) return null;
  const raw=priceProjects(examples,rates,{selected,current,today,nativeSources,currentEvidenceUnavailable});
  // A legacy release can include models without any verified, adopted or
  // reported price. Retain the printed rates and warn without inferring $0.
  if (!raw.priced.length) return el("p",{class:"muted",text:"No sample project can be priced from these rates."});
  const root=el("section",{class:"stats-block project-panel","aria-label":"Sample projects"});
  const section=el("div",{class:"project-display"});
  const head=el("div",{class:"project-top"},el("h3",{class:"section-label",text:"Sample projects"}),
    el("span",{class:"muted",text:"Calculations from published schedules"}));
  root.append(head,section);
  let loading=true,districtError=false;
  let unfolded=false;
  const small = ()=>typeof window!=="undefined" && window.matchMedia?.("(max-width: 49rem)")?.matches;
  const asKey = patch=>Object.fromEntries(Object.entries(patch).map(([k,value])=>["p"+k,value]));
  function apply(patch,focus) {
    // Amount bounds depend on the chosen unit. Never reinterpret a dollar
    // cutoff as dollars per square foot (or a ratio) on a view change.
    if (Object.hasOwn(patch,"unit")) Object.assign(patch,{min:"",max:""});
    if (patch.area && patch.area!=="custom") patch.peer="";
    if (patch.peer) patch.area="custom";
    const x=section.querySelector?.(".project-scroll");
    const scrollX=x?.scrollLeft||0, scrollY=x?.scrollTop||0;
    ctx.update(asKey(patch));
    draw();
    const grid=section.querySelector?.(".project-scroll");
    if (grid) {grid.scrollLeft=scrollX;grid.scrollTop=focus?0:scrollY;}
    if (focus==="#project-min") {
      const more=section.querySelector?.(".project-more");
      if (more) more.open=true;
    }
    if (focus) section.querySelector?.(focus)?.focus();
    ctx.refreshFilterBoxes?.(section);
  }
  function draw(){
    const model=EXAMPLES.find(m=>m.id===s.pmodel) || EXAMPLES[0];
    const v=stateView(s,model);
    v.publisher=ctx.publisher;
    v.chart=s.pchart==="yes";
    v.onChart=open=>{ if (root.isConnected && open!==(s.pchart==="yes")) ctx.update({pchart:open?"yes":""}); };
    const labelFor=k=>k===NONE ? "Not mapped" : areaName(k);
    const fields=facets(labelFor);
    const specific=[s.purpose,s.category].some(value=>splitChoice(value).length===1);
    const sample=raw.priced.filter(p=>p.model.id===model.id);
    const items=sample.filter(p=>eligibleSubtotal(p,specific)).map(p=>geography(p,ctx));
    const programOnly=sample.filter(p=>!eligibleSubtotal(p,specific) && (!targets || targets.has(p.name)));
    const base=items.filter(p=>!targets || targets.has(p.name));
    const municipal = p=>["city","county","combined"].includes(p.issuer);
    const defaultScope = base.some(municipal) ? ["city","county","combined"] : [];
    const picked=Object.fromEntries(Object.keys(fields).map(k=>[k,splitChoice(s["p"+k])]));
    if (!s.pissuer && !s.pvisible) picked.issuer=defaultScope;
    if (!s.pfresh && !s.pshow) picked.fresh=base.some(p=>p.freshness==="current" &&
      (!picked.issuer.length || picked.issuer.includes(p.issuer))) ? ["current"] : ["current","other","unknown"];
    const boxes={category:{...ctx.category,key:"scpcategory",label:"Fee categories"}};
    for (const [key,[label,read,text]] of Object.entries(fields)) {
      boxes[key]={key:"scp"+key,label,text,get:()=>picked[key].join("|"),
        apply:raw=>apply({[key]:raw,...(key==="issuer"?{visible:"all"}:key==="fresh"?{show:"all"}:{})}),
        options:()=>facetOptions(matching(base,fields,picked,key),read,text,{include:picked[key]}),
        many:false,search:key==="agency" || key==="county" || key==="ad" || key==="sd"};
    }
    const poolFilters=Object.fromEntries(Object.entries(fields).filter(([key])=>technical.has(key)));
    const scope=matching(items,poolFilters,picked);
    const inScope=matching(base,fields,picked);
    const custom={key:"scppeer",label:"Reference geography",get:()=>s.ppeer,text:labelFor,
      apply:peer=>apply({peer}),search:true,explicitSelection:true,emptyLabel:"Select…",
      note:"Count a whole agency once if it overlaps any selected area. Counties use the reported county field.",
      options:()=>facetOptions(scope,p=>p.areas,labelFor,{include:s.ppeer}).filter(x=>x.value!==NONE)};
    const options=({field,title,value,choices,reset=false})=>choiceBoxButton({
      key:"scp"+field,label:title,get:()=>value,options:choices,apply:choice=>apply({[field]:choice,...(reset?{min:"",max:""}:{})})});
    const stats=projectBenchmarks(inScope,scope,{area:v.area,statistic:v.statistic,match:v.match,
      selected:p=>p.areas.some(key=>v.custom.includes(key))});
    const columns=projectColumns(v);
    const visible=splitChoice(s.pcolumns);
    const metric=columns.find(c=>c.num && c.key===s.pmetric) || columns.find(c=>c.key==="price");
    v.metric=metric.key;
    const minimum=parseProjectBound(s.pmin),maximum=parseProjectBound(s.pmax);
    const invalidBounds=(Boolean(s.pmin) && minimum==null) || (Boolean(s.pmax) && maximum==null);
    const bounded=minimum!=null || maximum!=null;
    v.min=minimum==null?"":String(minimum); v.max=maximum==null?"":String(maximum);
    const shown=columns.filter(c=>c.always || (visible.length?visible.includes(c.key):c.shown) ||
       (bounded && c.key===metric.key) || (c.filter && picked[c.filter]?.length && ["sd","ad"].includes(c.filter)));
    const sort=shown.find(c=>c.key===s.psort) || shown.find(c=>c.key==="price");
    v.sort=sort.key;
    v.dir=s.pdir==="asc"?"asc":"desc";
    const rows=sortProjects(stats.filter(p=>{
      if (!bounded) return true;
      const n=metric.read(p);
      return n!=null && (minimum==null || n>=minimum) && (maximum==null || n<=maximum);
    }),sort.sort || sort.read,v.dir);
    v.district=Boolean(picked.ad.length || picked.sd.length || ctx.district ||
      (v.area==="custom" && v.custom.some(k=>!k.startsWith("county/"))));
    const words=[...scheduleFilters];
    if(v.area==="visible" && bounded) words.push("Reference before numeric filter");
    if(v.match==="categories") words.push("Reference requires the same priced fee categories");
    if (model.id==="townhome") words.push("Townhome prices and benchmarks include scenario classification assumptions; verify local applicability");
    for(const [k,[label,,text]]of Object.entries(fields)) {
      if(picked[k].length) words.push(label+" · "+labelList(picked[k],text));
    }
    if(bounded)words.push(metric.title+" "+(v.min||"−∞")+" to "+(v.max||"∞"));
    if(v.area==="custom") words.push("Reference · "+v.areaLabel);
    v.filters=words.join("   /   ") || "All priced samples, including historical schedules";
    v.source=desc(["mfa.amyc.us",ctx.release ? "Release "+ctx.release : "", "Viewed "+today,
      "Fees in USD. See Charges CSV for agency documents and calculation assumptions."].filter(Boolean));
    const dateStats=matching(base,fields,picked,"fresh");
    const periodCount=dateStats.filter(p=>p.freshness==="current").length;
    const count=el("p",{class:"project-count",role:"status"},
      el("b",{text:rows.length+" shown"})," · "+(base.length)+" priced for this home before table filters · "+
        periodCount+" with all included rates dated this period · "+rows.filter(p=>!p.complete).length+" partial shown");
    const geographyReady=(!loading && !districtError);
    const optionsArea=Object.fromEntries(Object.entries(areas).filter(([key])=>
      key!=="county" || inScope.some(countyAllowed) || v.area==="county"));
    const primary=el("div",{class:"toolbar project-primary"},
      options({field:"model",title:"Home",value:model.id,choices:EXAMPLES.map(m=>({value:m.id,label:m.label}))}),
      options({field:"unit",title:"Units",value:v.unit,choices:labelOf({home:"Per home",sqft:"Per sq ft"})}),
      options({field:"stat",title:"Benchmark",value:v.statistic,choices:labelOf({median:"Median",mean:"Mean"})}),
      options({field:"area",title:"Compare with",value:v.area,choices:labelOf(optionsArea)}),
      v.area==="custom" ? ctx.filterBoxButton(custom) : null,
      options({field:"match",title:"Peers",value:v.match,choices:labelOf(matches)}),
      options({field:"display",title:"Display",value:v.measure,choices:labelOf(measures)}));
    const secondary=el("div",{class:"toolbar project-controls"},
      ["agency","issuer","county","ad","sd","category","basis","complete","fresh"].map(k=>ctx.filterBoxButton(boxes[k])),
      btn("Reset table",()=>apply(Object.fromEntries(keys.map(k=>[k,""])))),
      columnPicker(columns,shown,apply));
    const numeric=numericFilter(v,columns,apply);
    const more=el("details",{class:"project-more",open:unfolded || !small()},
      el("summary",{text:"Filters & columns"+(bounded?" · Numeric filter on":"")}),secondary,numeric);
    more.ontoggle=()=>{ if (small() && more.isConnected) unfolded=more.open; };
    const table=makeGrid(rows,shown,v,ctx,boxes,apply);
    const tip=el("p",{class:"muted project-explain"},
      "One price per issuing agency. A range uses the midpoint of full alternatives. Other prices are an area-wide base or the stated scenario. ",
      "The "+v.statistic+" includes the agency itself when eligible. Countywide compares cities within their county and does not apply to county governments. ",
      "The ratio is blank when only the agency itself is available or the benchmark is zero. Fee categories filter both these examples and the rate table. Clear the rate filters to restore all charges.");
    const about=el("details",{class:"project-about"},
      el("summary",{text:"How to read these comparisons"}),tip,
      el("p",{text:"Prices use the same home size and density. Site, exemptions, tenure, credits and included programs can differ. Open ＋ for each calculation and its sources. A partial price covers only the named inputs. No statewide school maximum is added to municipal prices."}),
      el("p",{text:"Same fee categories requires exactly the same set of priced categories. Specific programs and omissions within a category can still vary. Each peer group uses the same issuer class, home, charge filters, date evidence, price basis and coverage selections. Statewide and named geographies ignore the table’s agency and location filters. Filtered agencies uses the rows selected before numeric cutoffs. Each agency contributes once. Prices are unweighted. Calculations retain cents and fractional midpoints before display rounding."}),
      el("p",{text:"Dated this period requires evidence for every included charge during the current fiscal year or applicable calendar year. Other or undated may mix vintages. An explicit end date is separate. This is a sample of modeled schedules. It cannot establish the amount due on a parcel or a census of all jurisdictions."}),
      el("p",{text:"¹ Priced lines refers to the first documented alternative. Other alternatives can use different inputs. The charges download lists every alternative separately. Never add mutually exclusive alternatives."}));
    const extra=[];
    if (v.district) extra.push(el("p",{class:"district-callout",text:"Count each agency once per group. Overlapping groups cannot be added. "+(ctx.districtCaveat?.() || "")}));
    if (loading) extra.push(el("p",{class:"muted",text:"Loading district boundaries…"}));
    if (!loading && !geographyReady) extra.push(el("p",{class:"muted",text:districtError?"Legislative district index unavailable.":""}));
    if (v.area==="custom" && !v.custom.length) extra.push(el("p",{class:"project-warning",text:"Choose one or more reference geographies to calculate the benchmark."}));
    if (v.area==="county" && inScope.some(p=>!countyAllowed(p))) extra.push(el("p",{class:"muted",text:"County governments, combined cities and counties, and agencies without one county have no countywide benchmark."}));
    if (v.area==="visible" && bounded) extra.push(el("p",{class:"muted",text:"Numeric cutoffs change the rows shown. The filtered benchmark uses the selection before those cutoffs."}));
    if (invalidBounds) extra.push(el("p",{class:"project-warning",text:"An invalid numeric cutoff in the link was ignored. Check the filter bounds."}));
    if (bounded && minimum!=null && maximum!=null && minimum>maximum) extra.push(el("p",{class:"project-warning",text:"The minimum exceeds the maximum."}));
    if (model.id==="townhome") extra.push(el("p",{class:"project-warning",role:"status",text:"Townhome figures are conditional sample scenarios, not determinations of the fee category that applies to any specific property. Benchmarks include these assumptions. Check Townhome scope and the source charges before using a price."}));
    if (rows.some(p=>p.freshness!=="current")) extra.push(el("p",{class:"project-warning",text:"This view includes older or undated schedules. Check the source dates before comparing."}));
    if (v.match === "all" && rows.some(p=>!p.complete || p.peer.partial)) extra.push(el("p",{class:"project-warning",role:"status",text:"All eligible compares partial fee subtotals with differing categories. Benchmarks may reflect fees not present in each agency's price. Select Same fee categories for a closer comparison; inspect exclusions and source dates before use."}));
    if (rows.some(p=>!p.complete)) extra.push(el("p",{class:"muted project-partial",text:"Partial prices include different sets of fees. Choose Same fee categories for closer comparisons. Expand ＋ for calculations, exclusions and sources."}));
    if (programOnly.some(p=>!picked.agency.length || picked.agency.includes(p.name))) extra.push(el("p",{class:"muted",text:"A zero for one fee alone is excluded from broad comparisons. Select its category to include those amounts."}));
    const sampleBands=summaryRows(rows,v,s,patch=>ctx.update(asKey(patch)));
    section.replaceChildren(...[primary,
      el("div",{class:"project-subheading"},el("strong",{text:model.spec}),
        " · Market-rate home · "+(v.area==="custom"?v.areaLabel:v.areaLabel.toLowerCase())+" "+v.statistic),
      more,count,...extra,rows.length?exportsPanel(rows,shown,v):null,table,sampleBands,about].filter(Boolean));
  }
  draw();
  if (typeof window!=="undefined" && ctx.ensureDistricts) {
    ctx.ensureDistricts().catch(()=>{districtError=true;}).then(()=>{
      loading=false;
      if (root.isConnected) draw();
    });
  }
  return root;
}

function summaryRows(rows,v,s,update) {
  if (!rows.length) return null;
  const fields={all:"All shown",county:"County",ad:"Assembly district",sd:"Senate district"};
  let field=choose(fields,s.pgroup,"county"),sort=["name","issuer","n","median","mean","min","max","partial","older","programs"].includes(s.pby) ? s.pby : v.statistic;
  let dir=s.porder==="asc"?"asc":"desc";
  const open=s.pgroups==="yes";
  const root=el("details",{class:"project-groups",open},el("summary",{text:"Summary statistics by geography"}));
  const holder=el("div",{});
  root.append(holder);
  const grouped = () => {
    const sets=new Map();
    for(const p of rows) {
      const keys=field==="all"?["All shown"]:field==="county"?[p.county||"Unknown county"]:p[field];
      for(const k of new Set(keys)) {
        const id=p.issuer+"|"+k;
        if(!sets.has(id)) sets.set(id,{name:field==="all"||field==="county"?k:areaName(k),issuer:ISSUERS[p.issuer],key:k,members:[]});
        sets.get(id).members.push(p);
      }
    }
    return [...sets.values()].map(({name,issuer,key,members})=>({
      name,issuer,key,model:v.model,...describe(members.map(p=>p.anchor)),
      partial:members.filter(p=>!p.complete).length,
      older:members.filter(p=>p.freshness!=="current").length,
      programs:sequence(members.flatMap(p=>p.programs)).length,
    }));
  };
  function draw(){
    const labels={name:fields[field],issuer:"Issuer",n:"n",median:"Median",mean:"Mean",min:"Minimum",max:"Maximum",
      partial:"Partial",older:"Other dates",programs:"Programs"};
    const money=["min","max","mean","median"];
    const sorted=sortProjects(grouped(),p=>p[sort],dir);
    const columns=Object.keys(labels);
    const column=(key)=>el("th",{class:"sortable"+(sort===key?" sort-"+dir:""),scope:"col",
      "aria-sort":key===sort?(dir==="asc"?"ascending":"descending"):"none"},
      btn(labels[key],()=>{
        dir=sort===key ? dir==="desc"?"asc":"desc" : ["name","issuer"].includes(key)?"asc":"desc";
        sort=key;update({by:sort,order:dir});draw();
      },{class:"th-btn"}));
    const csv=()=>saveTable("mfa-"+v.model.id+"-"+field+"-summary",
      sorted.map(p=>[...columns.map(k=>money.includes(k)?cash(toUnit(p[k],p,v.unit)):p[k]),
        v.model.label,unitName(v.unit),v.filters,v.source]),[...Object.values(labels),"Project","Unit","Filters","Data release"]);
    holder.replaceChildren(el("div",{class:"toolbar"},
      choiceBoxButton({key:"scpgroup",label:"Group by",get:()=>field,options:labelOf(fields),apply:value=>{field=value;update({group:field});draw();}}),
      btn("Summary CSV",csv)),el("p",{class:"muted",text:"Shown agencies only. Each agency counts once per group. Unmapped agencies drop out of district groups. Overlaps are counted in full. Group totals cannot be added."}),
      el("div",{class:"table-scroll",tabindex:"0"},el("table",{class:"grid project-summaries"},
        el("thead",{},el("tr",{},columns.map(column))),
        el("tbody",{},sorted.length ? sorted.map(p=>el("tr",{},columns.map(k=>el("td",{class:["name","issuer"].includes(k)?"":"num",
          text:money.includes(k)?usd(toUnit(p[k],p,v.unit)):p[k]})))) :
          el("tr",{},el("td",{colspan:columns.length,text:"No matched geography."}))))));
  }
  root.ontoggle=()=>{
    if (root.isConnected && root.open!==(s.pgroups==="yes")) update({groups:root.open?"yes":""});
    if (root.open && !holder.children.length) draw();
  };
  if (open) draw();
  return root;
}
