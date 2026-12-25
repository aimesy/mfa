// The on-screen graphic is also the export. Paths and text only, no external
// fonts, styles, images or document links in the downloaded SVG.
import { el, svg } from "./dom.js";
import { csvText, downloadText } from "./export.js";
import { ISSUERS, describe } from "./project-analysis.js";

const dollars = new Intl.NumberFormat("en-US", {style:"currency", currency:"USD", minimumFractionDigits:0, maximumFractionDigits:2});
const precise = new Intl.NumberFormat("en-US", {style:"currency", currency:"USD", minimumFractionDigits:2, maximumFractionDigits:2});
export const usd = cents => Number.isFinite(cents) ? (cents % 100 === 0 ? dollars : precise).format(cents / 100) : "—";
export const multiple = n => !Number.isFinite(n) ? "—" : n > 0 && n < .05 ? "<0.1×" : n.toFixed(1) + "×";
export const toUnit = (x,p,unit) => x == null ? null : x / (unit === "sqft" ? p.model.sqft : 1);
export const unitName = u => u === "sqft" ? "per square foot" : "per home";
const ink = "#172c3a", muted = "#455865", teal = "#02685e", copper = "#a14610", light = "#dae2e5";
const line = (root,x1,y1,x2,y2,color,width,extra={}) =>
  root.append(svg("line",{x1,x2,y1,y2,stroke:color,"stroke-width":width,...extra}));
const text = (root,x,y,value,size=16,fill=ink,weight=400,anchor="start") =>
  root.append(svg("text",{x,y,text:value,"font-size":size,"font-weight":weight,fill,"text-anchor":anchor}));
// Measure the actual type used in the SVG. A character count alone lets
// district names and wide amounts run into the neighbouring columns.
function measureText() {
  const pen = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
  return (value, size, weight = 400) => {
    if (!pen) return value.length * size * .65;
    pen.font = weight+" "+size+"px Arial, Helvetica, sans-serif";
    return pen.measureText(value).width;
  };
}
function wrap(value, width, measure) {
  const lines = [];
  for (let word of String(value).trim().split(/\s+/)) {
    const last=lines.length-1;
    if (last>=0 && measure(lines[last]+" "+word)<=width) {
      lines[last]+=" "+word;
      continue;
    }
    let part="";
    for (const ch of word) {
      if (part && measure(part+ch)>width) { lines.push(part); part=""; }
      part+=ch;
    }
    if (part) lines.push(part);
  }
  return lines;
}
export function projectGraphic(rows, view) {
  const {model, areaLabel, statistic, unit, filters, source, measure} = view;
  const ratio = measure === "multiple", delta = measure === "difference";
  const benchmark = (view.area==="custom" ? areaLabel : areaLabel.toLowerCase())+" "+statistic;
  const name = ratio ? "Multiple of "+benchmark : delta ? "Difference from "+benchmark : "Fees "+unitName(unit);
  const title = model.label+" · "+name;
  const width=1240, start=327, end=739, pad=28;
  const measureWidth=measureText();
  const wrapAt=(value,limit,size,weight=400)=>wrap(value,limit,part=>measureWidth(part,size,weight));
  const root = svg("svg", {role:"img","aria-label":title, class:"project-graphic",
    width, "font-family":"Arial, Helvetica, sans-serif","font-variant-numeric":"tabular-nums"});
  root.append(svg("title",{text:title}),svg("desc",{text:filters+" · "+source}));
  const background = svg("rect",{width,fill:"#fff"});
  root.append(background);
  const reading = (p, x) => {
    if (x == null) return null;
    if (ratio) return p.benchmark > 0 ? x/p.benchmark : null;
    if (delta) return p.benchmark == null ? null : toUnit(x-p.benchmark,p,unit);
    return toUnit(x,p,unit);
  };
  const label = v => ratio ? multiple(v) : usd(v);
  const marks = rows.map(p=>({p, x:reading(p,p.anchor),lo:reading(p,p.low),hi:reading(p,p.high), ref:reading(p,p.benchmark)}));
  const values = marks.flatMap(m=>[m.x,m.lo,m.hi,m.ref]).filter(Number.isFinite);
  const min = Math.min(0,...values), max = Math.max(0,...values);
  const scale = v => start+(v-min)/(max-min||1)*(end-start);
  text(root,pad,34,"CALIFORNIA MITIGATION FEE DATABASE    /    SAMPLE PROJECTS",15,teal,700);
  text(root,width-pad,34,"mfa.amyc.us",16,muted,600,"end");
  let y=76;
  const paragraph = (value,size=16,leading=22,color=muted,bold=400) => {
    for (const part of wrapAt(value,width-pad*2-12,size,bold)) { text(root,pad,y,part,size,color,bold); y+=leading; }
  };
  paragraph(title,28,34,ink,700);
  const subtitle=ratio || delta ? unitName(unit) : "Compared with "+benchmark;
  paragraph(model.spec+"  ·  "+subtitle+"  ·  "+rows.length+(rows.length===1?" agency shown":" agencies shown"),19,26,ink);
  paragraph(filters);
  const same = rows.every(p => p.benchmark===rows[0].benchmark && p.peer===rows[0].peer);
  if (same && rows[0]?.benchmark!=null) {
    const p=rows[0];
    const place=view.area==="county"?p.county+" County":areaLabel;
    paragraph(`${place} ${statistic}  ${usd(toUnit(p.benchmark,p,unit))}   ·   ${ISSUERS[p.issuer]} sample   n = ${p.peer.n}   ·   ${p.peer.partial} partial   ·   ${p.peer.older} older or undated`,18,26,teal,700);
  }
  const shownGroups=new Map();
  for (const p of rows) {
    if (!shownGroups.has(p.issuer)) shownGroups.set(p.issuer,[]);
    shownGroups.get(p.issuer).push(p.anchor);
  }
  for (const [issuer, prices] of shownGroups) {
    const stats=describe(prices);
    if (stats.n<2 || (same && rows[0].peer.n===stats.n &&
        rows[0].peer.members.every(p=>rows.some(r=>p.name===r.name)))) continue;
    paragraph(ISSUERS[issuer]+" rows shown · "+statistic+" "+usd(toUnit(stats[statistic],rows[0],unit))+
      " · n = "+stats.n,16,23,ink,600);
  }
  y+=14;
  text(root,pad,y,"ISSUING AGENCY",13,muted,700);
  text(root,start,y,label(min),14,muted);
  text(root,end,y,label(max),14,muted,400,"end");
  text(root,938,y,delta ? "DIFFERENCE" : "FEE",13,muted,700,"end");
  text(root,1080,y,statistic.toUpperCase(),13,copper,700,"end");
  text(root,1124,y,"n",14,muted,700,"end");
  text(root,1212,y,"RATIO",13,muted,700,"end");
  y+=10;
  for (const {p, x,lo,hi,ref} of marks) {
    const names=wrapAt(p.name + (p.complete?"":" *"),start-pad-18,16,600);
    const location = [p.county ? p.county+" Co." : "",ISSUERS[p.issuer],p.freshness==="current"?"":"†"].filter(Boolean).join(" · ");
    const note = wrapAt(location,start-pad-18,14);
    const relative=ratio && p.ratio!=null ? multiple(p.ratio)+" "+benchmark : "";
    const caption=relative && measureWidth(relative,14,600)>start-pad-18 ?
      multiple(p.ratio)+" selected "+statistic : relative;
    if (caption) note.push(caption);
    const h= Math.max(58,16+names.length*20+note.length*17);
    const cy=y+h/2;
    line(root,pad,y,width-pad,y,light,1);
    names.forEach((s,i)=>text(root,pad,y+22+i*20,s,16,ink,600));
    note.forEach((s,i)=>text(root,pad,y+21+names.length*20+i*17,s,14,s===caption?teal:muted,s===caption?600:400));
    line(root,start,cy,end,cy,"#f0f4f5",12);
    if (min<0) line(root,scale(0),y,scale(0),y+h,muted,1);
    if (Number.isFinite(x)) {
      line(root,scale(0),cy,scale(x),cy,"#9ddbd0",12);
      if (lo!==hi) {
        line(root,scale(lo),cy,scale(hi),cy,teal,2);
        for (const v of [lo,hi]) line(root,scale(v),cy-7,scale(v),cy+7,teal,2);
      }
      if (Number.isFinite(ref)) line(root,scale(ref),cy-13,scale(ref),cy+13,copper,2.5);
      root.append(svg("circle",{cx:scale(x),cy,r:5,fill:teal,stroke:"#fff","stroke-width":1}));
    } else text(root,start+10,cy+5,p.reason || "No comparison",14,muted);
    text(root,938,cy+3,ratio ? usd(toUnit(p.anchor,p,unit)) : label(x),17,ink,700,"end");
    if (p.low!==p.high && (!delta || p.benchmark!=null)) {
      const left=delta?label(lo):usd(toUnit(p.low,p,unit));
      const right=delta?label(hi):usd(toUnit(p.high,p,unit));
      const range=left+" to "+right;
      const font=Math.min(12,12*(938-end-10)/measureWidth(range,12));
      text(root,938,cy+21,range,font,muted,400,"end");
    }
    text(root,1080,cy+3,usd(toUnit(p.benchmark,p,unit)),16,copper,600,"end");
    text(root,1124,cy+3,p.peer.n || "—",15,muted,400,"end");
    text(root,1212,cy+3,multiple(p.ratio),15,ink,600,"end");
    y+=h;
  }
  line(root,pad,y,width-pad,y,light,1);
  y+=25;
  paragraph(`Dot = base, scenario or midpoint. Whiskers = range. Reference line = ${statistic}. * Partial fees. † Other dates.`);
  if (rows.some(p=>!p.complete || p.peer.partial)) paragraph("Partial prices omit fees. Included programs and project conditions can differ across agencies.");
  paragraph("Each modeled agency counts once in its issuer class. Eligible agencies include themselves. Samples exclude unpriced agencies.");
  if (view.district) paragraph("Agencies count in full in each district they overlap. A boundary alone does not establish liability.");
  paragraph(source,15,21,muted);
  const height=y+8;
  root.setAttribute("viewBox",`0 0 ${width} ${height}`);
  root.setAttribute("height",height);
  background.setAttribute("height",height);
  return root;
}

export function saveSvg(graphic,name) {
  const string=new XMLSerializer().serializeToString(graphic);
  downloadText(string, name+".svg","image/svg+xml;charset=utf-8");
}
export async function savePng(graphic,name) {
  const raw=new XMLSerializer().serializeToString(graphic);
  const url=URL.createObjectURL(new Blob([raw],{type:"image/svg+xml;charset=utf-8"}));
  try {
    const img=new Image();
    img.src=url;
    await img.decode();
    const {width,height}=graphic.viewBox.baseVal;
    const factor=Math.min(2,15000/height,Math.sqrt(35000000/(width*height)));
    const canvas=el("canvas",{width:Math.ceil(width*factor),height:Math.ceil(height*factor)});
    const ctx=canvas.getContext("2d");
    if (!ctx) throw Error("Canvas unavailable.");
    ctx.fillStyle="#fff"; ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(img,0,0,canvas.width,canvas.height);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));
    if (!blob) throw Error("Image conversion failed.");
    downloadText(blob,name+".png","image/png");
  } finally { URL.revokeObjectURL(url); }
}
export function saveTable(filename, data, labels) {
  downloadText(csvText(labels,data),filename+".csv","text/csv");
}
