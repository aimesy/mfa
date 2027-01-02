'use strict';

(() => {
  // Oakland Planning and Zoning Controls, layer 21. This is the unchanged
  // WGS84 FeatureCollection, checked against the city's Impact Fee Zones map.
  const ZONE_SHA256 = '4742fe4e272accfede1bafeae299ca6f40a318c3b738c6e566c7ac4d9fb44034';
  // Build substitutes exact content-addressed public asset paths. The null
  // marker permits the unbundled source to run in existing local unit tests.
  const ASSET_PATHS = null; // BUILD_ASSET_PATHS
  const assetPath = path => {
    if (!ASSET_PATHS) return path;
    const pinned = ASSET_PATHS[path];
    if (typeof pinned !== 'string') throw new Error('Unpinned public asset');
    return pinned;
  };
  const ZONE_URL = assetPath('/oakland-fee-zones.geojson');
  const PARCEL_URL = 'https://services.arcgis.com/9tC74aDHuml0x5Yz/ArcGIS/rest/services/Oakland_Parcels_Public/FeatureServer/0/query';
  const CHICO = null; // BUILD_CHICO
  const MARGIN = 50; // Approximate feet on either side of every fee-zone outline.
  const LIMIT = 8;
  const inBounds = (x, y) => Number.isFinite(x) && Number.isFinite(y) &&
    x >= -122.37 && x <= -122.08 && y >= 37.66 && y <= 37.90;

  // This affine transform preserves containment and crossings in the published
  // longitude/latitude linework. Both scales round down across Oakland, so
  // distances near the safety margin err toward withholding a determination.
  const local = ([lng, lat]) => [(lng + 122.25) * 285000, (lat - 37.8) * 360000];
  const same = (a, b) => a[0] === b[0] && a[1] === b[1];
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  function segment(a, b) {
    return {a, b, left: Math.min(a[0], b[0]), right: Math.max(a[0], b[0]),
      bottom: Math.min(a[1], b[1]), top: Math.max(a[1], b[1])};
  }
  function apart(s, t, margin) {
    return s.left > t.right + margin || s.right < t.left - margin ||
      s.bottom > t.top + margin || s.top < t.bottom - margin;
  }
  function near(p, {a,b}, margin) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const u = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy);
    const t = Math.min(1, Math.max(0, u));
    return (p[0] - a[0] - t * dx) ** 2 + (p[1] - a[1] - t * dy) ** 2 <= margin ** 2;
  }
  function touches(s, t, margin) {
    if (apart(s, t, margin)) return false;
    if (!apart(s, t, 0) &&
        cross(s.a, s.b, t.a) * cross(s.a, s.b, t.b) <= 0 &&
        cross(t.a, t.b, s.a) * cross(t.a, t.b, s.b) <= 0) return true;
    return margin > 0 && (near(s.a, t, margin) || near(s.b, t, margin) ||
      near(t.a, s, margin) || near(t.b, s, margin));
  }
  function inside(p, ring) {
    let odd = false;
    for (const {a, b} of ring) {
      if ((a[1] > p[1]) !== (b[1] > p[1]) &&
          p[0] < a[0] + (p[1] - a[1]) * (b[0] - a[0]) / (b[1] - a[1])) odd = !odd;
    }
    return odd;
  }
  const contains = (p, polygon) => inside(p, polygon[0]) &&
    !polygon.some((ring, i) => i > 0 && inside(p, ring));
  function check(condition) {
    if (!condition) throw new Error('Invalid city geometry');
  }
  function ringEdges(coordinates) {
    check(Array.isArray(coordinates) && coordinates.length >= 4);
    const points = [];
    for (const c of coordinates) {
      check(Array.isArray(c) && c.length === 2 && c.every(Number.isFinite) &&
        c[0] > -123 && c[0] < -122 && c[1] > 37 && c[1] < 38);
      const p = local(c);
      if (!points.length || !same(points.at(-1), p)) points.push(p);
    }
    check(points.length >= 4 && same(points[0], points.at(-1)));
    const edges = points.slice(1).map((p,i) => segment(points[i], p));
    check(Math.abs(edges.reduce((area, e) => area + cross(points[0], e.a, e.b), 0)) > 0);
    return edges;
  }
  // Reject malformed or self-crossing city parcel shapes before using them to
  // identify a parcel. Shared edges in the fee data are checked separately.
  function parcelPolygons(geometry) {
    check(geometry && ['Polygon','MultiPolygon'].includes(geometry.type));
    const raw = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    check(Array.isArray(raw) && raw.length > 0);
    const polygons = raw.map(p => {
      check(Array.isArray(p) && p.length > 0);
      return p.map(ringEdges);
    });
    const edges = [];
    for (const polygon of polygons) {
      for (const ring of polygon) {
        ring.forEach((edge,i) => {
          // Adjacent edges may meet at their common endpoint only.
          const next = ring[(i + 1) % ring.length];
          check(!near(next.b, edge, 1e-7) && !near(edge.a, next, 1e-7));
          edges.push({edge, next});
        });
      }
    }
    edges.sort((s,t) => s.edge.left - t.edge.left);
    for (let i = 0; i < edges.length; i++) {
      const s = edges[i];
      for (let j = i + 1; j < edges.length && edges[j].edge.left <= s.edge.right; j++) {
        const t = edges[j];
        if (s.next !== t.edge && t.next !== s.edge) check(!touches(s.edge, t.edge, 0));
      }
    }
    for (const polygon of polygons) {
      for (const hole of polygon.slice(1)) {
        const p = hole[0].a;
        check(inside(p, polygon[0]) && !polygon.some((r,i) => i && r !== hole && inside(p,r)));
      }
      check(!polygons.some(other => other !== polygon && contains(polygon[0][0].a, other)));
    }
    return polygons;
  }

  function zoneIndex(data) {
    check(data.type === 'FeatureCollection' && !data.exceededTransferLimit &&
      Array.isArray(data.features) && data.features.length === 3);
    const zones = new Map();
    for (const f of data.features) {
      const zone = /^Fee Zone ([123])$/.exec(f.properties?.NAME)?.[1];
      check(zone && !zones.has(zone) && f.geometry.type === 'Polygon' && f.geometry.coordinates.length);
      zones.set(zone, f.geometry.coordinates.map(ringEdges));
    }
    const rings = [...zones.values()].flat();
    return {zones, rings, edges: rings.flat()};
  }
  function pointZone(index, point) {
    const p = local(point);
    const box = segment(p,p);
    const matches = [...index.zones].filter(([,polygon]) => contains(p, polygon));
    if (matches.length > 1) return {kind:'overlap'};
    if (index.edges.some(s => !apart(s, box, MARGIN) && near(p, s, MARGIN))) return {kind:'edge'};
    return matches.length ? {kind:'point', zone:matches[0][0]} : {kind:'outside'};
  }
  // TIGER place geometry is an approximate municipal context, not a parcel.
  // A conservative 50m buffer on all rings with rounded-down meter scales
  // withholds an estimate near any boundary.
  function chicoPoint(boundary, lng, lat, geoid='0613014') {
    if (!Number.isFinite(lng) || !Number.isFinite(lat) || lng < -125 || lng > -114 || lat < 32 || lat > 42) return 'outside';
    const f = boundary?.features?.[0];
    if (boundary?.features?.length !== 1 || f?.properties?.GEOID !== geoid) return 'unavailable';
    const g = f.geometry, raw = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
    const project = ([x,y]) => [(x + 122)*80000,(y-39)*110000], p = project([lng,lat]);
    const polygons = raw.map(poly => poly.map(ring => ring.slice(1).map((c,j)=>segment(project(ring[j]),project(c)))));
    if (!polygons.length || polygons.some(poly=>!poly.length || poly.some(ring=>ring.length<3))) return 'unavailable';
    if (polygons.flat(2).some(edge=>near(p,edge,50))) return 'edge';
    return polygons.some(poly=>contains(p,poly)) ? 'inside' : 'outside';
  }
  function validCityDate(date) {
    if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))return false;
    const millis=Date.parse(date+'T00:00:00Z');
    return Number.isFinite(millis)&&new Date(millis).toISOString().slice(0,10)===date;
  }
  function chicoEstimate(scenario, {point, units, unitSF, date, affirmed, densityAffirmed}) {
    if (point !== 'inside' || !affirmed || (scenario.required_density&&densityAffirmed!==true) || !Number.isSafeInteger(units) || units < 1 || units > 999999 ||
      !validCityDate(date) || date < scenario.start_date || date > scenario.review_window_end) return null;
    const bands=scenario.bands;
    let sourceRows=scenario.components, band=null;
    if(bands){
      if(units!==1||!Number.isSafeInteger(unitSF))return null;
      const matches=bands.filter(b=>unitSF>=b.min_unit_sf&&unitSF<=b.max_unit_sf);
      if(matches.length!==1)return null;
      band=matches[0];
      sourceRows=band.components;
    }
    if(!Array.isArray(sourceRows))return null;
    const components = sourceRows.map(row=>({...row,cents:row.cents_per_dwelling_unit * units}));
    const total=components.reduce((sum,c)=>sum+c.cents,0);
    let fireOptions=null;
    if(band&&scenario.fire_options){
      const matches=scenario.fire_options.bands.filter(x=>x.min_sf===band.min_unit_sf&&x.max_sf===band.max_unit_sf);
      const opt=matches[0];
      if(matches.length===1&&opt.other_three_partial_cents===total&&opt.alternatives.length===2&&opt.alternatives.every(x=>x.conditional_selected_four_subtotal_cents===total+x.current_rate_cents_per_dwelling_unit))fireOptions=opt;
    }
    return {components,total,band:band?{min:band.min_unit_sf,max:band.max_unit_sf}:null,fireOptions};
  }
  function parcelZone(index, point, zone, data) {
    if (!data || data.error || data.type !== 'FeatureCollection' || !Array.isArray(data.features))
      return {kind:'unavailable'};
    if (data.exceededTransferLimit || data.properties?.exceededTransferLimit ||
        data.features.length >= LIMIT) return {kind:'incomplete'};
    if (data.features.length > 1) return {kind:'multiple'};
    if (!data.features.length) return {kind:'missing'};
    const f = data.features[0];
    let polygons;
    try {
      check(f.type === 'Feature' && f.properties && typeof f.properties === 'object');
      polygons = parcelPolygons(f.geometry);
    } catch {
      return {kind:'invalid'};
    }
    const p = local(point);
    const edges = polygons.flat(2);
    if (edges.some(s => near(p, s, 0.5))) return {kind:'parcelEdge'};
    if (!polygons.some(poly => contains(p, poly))) return {kind:'mismatch'};

    // Check the entire parcel, including disconnected parts and holes. A
    // centroid, a single click or just the vertices can miss a narrow crossing.
    // A complete zone outline can also sit entirely inside a parcel.
    for (const polygon of polygons) {
      const insideZone = [...index.zones].filter(([,g]) => contains(polygon[0][0].a, g));
      if (insideZone.length !== 1 || insideZone[0][0] !== zone ||
          index.rings.some(r => contains(r[0].a, polygon))) return {kind:'split', feature:f};
    }
    if (edges.some(s => index.edges.some(t => touches(s, t, MARGIN))))
      return {kind:'split', feature:f};
    return {kind:'parcel', feature:f};
  }

  // Oakland FY 2026–27, published schedule pp. 15–16, cents per square foot.
  const rates = {
    multi: [[190,114,3735],[114,114,3014],[38,114,0]],
    town: [[228,76,1547],[152,76,1133],[76,76,0]],
    single: [[304,76,1307],[228,76,938],[76,76,0]]
  };
  const names = ['Capital improvements','Transportation','Affordable housing'];
  // OMC 15.72.040(C), 15.72.050(A), 15.74.040(C) and 15.74.050(C).
  // The first two fees use the net increase. Only the housing fee deducts
  // the area of the four smallest homes. Never substitute an average.
  const whole = n => Number.isSafeInteger(n) && n > 0 && n <= 9999999;
  function estimate(zone, {use, units, area, date, scope, smallest, removedUnits, removedArea}) {
    if (!['1','2','3'].includes(zone)) return {message:'No verified zone'};
    if (!/^\d{4}-\d\d-\d\d$/.test(date) || date < '2026-07-01' || date > '2027-06-30' ||
        !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10) !== date)
      return {message:'Use a date in FY 2026–27'};
    if (!Object.hasOwn(rates, use)) return {message:'Choose a housing type'};
    if (!['new','removed'].includes(scope))
      return {message:'Project review needed', detail:scope === 'pud' ?
        'Oakland’s small-home and two-to-four-home exemptions exclude planned unit developments. Confirm the project’s treatment with the city.' :
        'Other project types may have different fees or exemptions.'};
    if (!whole(units) || (use === 'single' && units !== 1) || (use === 'multi' && units < 2))
      return {message:use === 'multi' ? 'Enter at least two homes' : 'Enter a whole number of homes'};
    if (!whole(area)) return {message:'Enter whole square feet (1–9,999,999)'};
    if (units > area) return {message:'Check the number of homes and total area'};
    let net = area;
    if (scope === 'removed') {
      if (!whole(removedUnits) || !whole(removedArea))
        return {message:'Enter removed homes and area'};
      if (removedUnits > removedArea)
        return {message:'Check the removed homes and area'};
      if (removedUnits >= units || removedArea >= area)
        return {message:'Project review needed', detail:'This estimate requires a net increase in both homes and residential area.'};
      net -= removedArea;
    }
    const prices = rates[use][Number(zone) - 1];
    let housing = net, detail = '', reason = '';
    if (prices[2] === 0) {
      detail = 'Oakland lists a $0 affordable housing rate in Zone 3 for FY 2026–27.';
    } else if (units === 1 && area <= 1750) {
      housing = 0;
      reason = 'Small home exemption';
      detail = 'A single home of 1,750 sq ft or less on its lot is exempt from the affordable housing fee outside a planned unit development.';
    } else if (units >= 2 && units <= 4) {
      housing = 0;
      reason = 'Two to four homes';
      detail = 'Two to four homes on one parcel are exempt from the affordable housing fee outside a planned unit development.';
    } else if (units > 4) {
      if (!whole(smallest) || smallest < 4 || smallest * units > 4 * area || smallest > net) {
        const missing = smallest === null;
        const conflict = whole(smallest) && smallest >= 4 && smallest * units <= 4 * area && smallest > net;
        const message = missing ? 'Enter the four smallest homes’ area' :
          conflict ? 'Project review needed' : 'Check the four smallest homes’ area';
        detail = missing ? 'The housing fee needs the actual combined area of the four smallest homes. No subtotal is shown.' :
          conflict ? 'The four-home deduction exceeds the net additional area. Confirm the housing fee with Oakland.' :
          'Use at least four whole square feet total. The four smallest homes cannot average more than all the homes together.';
        return {message, detail, prices, areas:[net,net,null],
          fees:[net * prices[0], net * prices[1], null]};
      }
      housing -= smallest;
      detail = 'Only the affordable housing fee deducts the four smallest homes.';
    }
    const areas = [net, net, housing];
    const fees = prices.map((cents,i) => cents * areas[i]);
    return {total:fees.reduce((a,b) => a+b, 0), fees, prices, areas, reason, detail};
  }
  function oaklandDate(now) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone:'America/Los_Angeles', year:'numeric', month:'2-digit', day:'2-digit'
    }).formatToParts(now);
    return ['year','month','day'].map(k => parts.find(p => p.type === k).value).join('-');
  }
  if (typeof document === 'undefined') {
    module.exports = {chicoPoint, chicoEstimate, zoneIndex, pointZone, parcelZone, estimate, oaklandDate, inBounds, ZONE_SHA256};
    return;
  }

  const $ = id => document.getElementById(id);
  const currency = new Intl.NumberFormat('en-US',{style:'currency', currency:'USD'});
  const money = cents => currency.format(cents / 100);
  let selectedZone = null, pointOnly = false, resultPrompt = 'Locate a project';
  let revision = 0, active, zoneData;

  function render() {
    const use = $('use').value;
    const scope = $('scope').value;
    const multi = use === 'multi' || use === 'town';
    const units = use === 'single' ? 1 : $('units').valueAsNumber;
    const allowed = scope === 'new' || scope === 'removed';
    $('unitCount').hidden = !multi || !allowed;
    $('units').min = use === 'multi' ? '2' : '1';
    $('removals').hidden = scope !== 'removed';
    $('smallestField').hidden = !multi || !allowed || !whole(units) || units < 5 || selectedZone === '3';
    $('fees').replaceChildren();
    const result = selectedZone ? estimate(selectedZone, {
      use, units, scope, area:$('area').valueAsNumber, date:$('date').value,
      smallest:$('smallest').value === '' && !$('smallest').validity.badInput ? null : $('smallest').valueAsNumber,
      removedArea:$('removedArea').valueAsNumber, removedUnits:$('removedUnits').valueAsNumber
    }) : {message:resultPrompt};
    $('note').textContent = (pointOnly ? 'Point estimate only. The full parcel is unverified. ' : '') +
      (result.detail ? result.detail + ' ' : '') + 'Other city, utility and school charges are excluded.';
    $('result').textContent = result.message || money(result.total);
    if (result.fees) result.fees.forEach((fee,i) => {
      const row = $('fees').insertRow();
      const label = row.insertCell();
      label.textContent = names[i];
      const basis = document.createElement('small');
      const exempt = i === 2 && result.reason;
      basis.textContent = exempt || (fee === null ? 'Area unverified' :
        result.areas[i].toLocaleString('en-US') + ' sq ft × ' + money(result.prices[i]));
      label.append(document.createElement('br'), basis);
      row.insertCell().textContent = fee === null ? 'Pending' : money(fee);
    });
  }
  function show(label, state, prompt, zone = null, only = false) {
    $('zone').textContent = label;
    $('zone').dataset.state = state;
    const badge = $('mapZone');
    if (badge) {
      badge.textContent = label;
      badge.dataset.state = state;
      badge.hidden = state === 'idle';
    }
    selectedZone = zone;
    pointOnly = only;
    resultPrompt = prompt;
    render();
  }

  // Preserve a lookup which finishes before the style loads. The selected
  // parcel and reviewed district have distinct sources, and only Oakland
  // mode can initiate a parcel lookup.
  const oaklandView = {center:[-122.2714,37.8002],zoom:15};
  let mapMode = 'oakland', mapReady = false, districtRevision = 0;
  let districtLoad = null, districtModule = null, districtModuleAttempts = 0;
  let districtData = null, districtSource = null;
  let historyLoad = null, historyData = null, historySources = [], historyModule = null, historyAttempts = 0;
  let map, marker, overlay = {type:'FeatureCollection',features:[]};
  let boundaryRender = null;
  const waterModes = Object.freeze({
    'water-otay-ca3710034':'Otay Water District',
    'water-eastern-ca3310009':'Eastern Municipal Water District',
    'water-point-reyes-ca2110006':'North Marin Water District — Point Reyes water system',
    'water-santa-clarita-ca1910240':'Santa Clarita Valley Water Agency',
    'water-las-virgenes-ca1910225':'Las Virgenes Municipal Water District',
    'water-alameda-ca0110001':'Alameda County Water District',
    'water-marin-ca2110002':'Marin Municipal Water District',
    'water-palmdale-ca1910102':'Palmdale Water District',
    'water-rancho-california-ca3310038':'Rancho California Water District',
    "water-carmichael-ca3410004":"Carmichael Water District",
    "water-valley-of-the-moon-ca4910013":"Valley of the Moon Water District",
    "water-mission-springs-ca3310008":"Mission Springs Water District",
    "water-east-valley-ca3610064":"East Valley Water District",
    "water-south-coast-ca3010042":"South Coast Water District",
    "water-citrus-heights-ca3410006":"Citrus Heights Water District",
    "water-san-juan-ca3410021":"San Juan Water District",
    "water-marina-coast-ca2710017":"Marina Coast Water District",
    "water-lake-hemet-ca3310022":"Lake Hemet Municipal Water District — main water system",
    "water-pajaro-ca2710020":"Pajaro/Sunny Mesa Community Services District — Pajaro water system",
    "water-indian-wells-ca1510017":"Indian Wells Valley Water District",
    "water-rancho-murieta-ca3410005":"Rancho Murieta Community Services District",
    "water-jurupa-ca3310021":"Jurupa Community Services District",
    "water-montara-ca4110010":"Montara Water and Sanitary District",
    "water-walnut-valley-ca1910234":"Walnut Valley Water District",
    "water-kirkwood-ca0210002":"Kirkwood Meadows Public Utility District",
    "water-grizzly-lake-delleker-ca3200104":"Grizzly Lake Community Services District — Delleker water system",
    "water-coastside-ca4110011":"Coastside County Water District",
    "water-fair-oaks-ca3410009":"Fair Oaks Water District",
    "water-plumas-eureka-ca3210011":"Plumas Eureka Community Services District",
    "water-idyllwild-ca3310019":"Idyllwild Water District",
    "water-mariposa-ca2210001":"Mariposa Public Utility District",
    "water-chester-ca3210009":"Chester Public Utility District",
    "water-truckee-donner-main-ca2910003":"Truckee-Donner Public Utility District — main water system",
    "water-san-lorenzo-ca4410014":"San Lorenzo Valley Water District",
    "water-groveland-ca5510009":"Groveland Community Services District",
    "water-el-toro-ca3010079":"El Toro Water District",
    "water-big-bear-city-ca3610008":"Big Bear City Community Services District",
    "water-mammoth-ca2610001":"Mammoth Community Water District",
    "water-crescenta-ca1910028":"Crescenta Valley Water District",
    "water-burney-ca4510003":"Burney Water District",
    "water-hamilton-branch-ca3210010":"Hamilton Branch Community Services District",
    "water-castroville-ca2710005":"Castroville Community Services District",
    "water-winton-ca2410010":"Winton Water & Sanitary District",
    "water-grizzly-lake-crocker-ca3200107":"Grizzly Lake Community Services District — Crocker/Welch water system",
    "water-sierra-lakes-ca3110017":"Sierra Lakes County Water District",
    "water-santa-nella-ca2410018":"Santa Nella County Water District",
    "water-olivehurst-ca5810003":"Olivehurst Public Utility District",
    "water-hidden-valley-lake-ca1710015":"Hidden Valley Lake CSD",
    "water-rubidoux-ca3310044":"Rubidoux Community Services District",
    "water-alpine-springs-ca3110029":"Alpine Springs County Water District — Placer system",
    "water-boron-ca1510002":"Boron Community Services District",
    "water-sunnyslope-ca3510003":"Sunnyslope County Water District",
    "water-truckee-hirschdale-ca2910010":"Truckee-Donner Public Utility District — Hirschdale water system",
    "water-mojave-ca1510014":"Mojave Public Utility District",
    "water-lake-hemet-garner-ca3310052":"Lake Hemet Municipal Water District — Garner Valley water system",
    "water-scwa-laguna-vineyard-ca3410029":"Sacramento County Water Agency — Laguna/Vineyard water system",
    "water-scwa-mather-sunrise-ca3410704":"Sacramento County Water Agency — Mather/Sunrise water system",
    "water-scwa-arden-park-vista-ca3410002":"Sacramento County Water Agency — Arden Park Vista water system",
    "water-tud-sonora-jamestown-ca5510001":"Tuolumne Utilities District — Sonora/Jamestown water system",
    "water-tud-upper-basin-ca5510012":"Tuolumne Utilities District — Upper Basin water system",
    "water-tud-tuolumne-ca5510003":"Tuolumne Utilities District — Tuolumne water system",
    "water-ccwd-ebbetts-pass-ca0510016":"Calaveras County Water District — Ebbetts Pass water system",
    "water-ccwd-jenny-lind-ca0510006":"Calaveras County Water District — Jenny Lind water system",
    "water-ccwd-copper-cove-ca0510017":"Calaveras County Water District — Copper Cove water system",
    "water-pcwa-weimar-ca3110035":"Placer County Water Agency — Weimar water system",
    "water-hesperia-ca3610024":"Hesperia Water District — selected drinking-water system",
    "water-western-ca3310049":"Western Municipal Water District — CA3310049 selected water system",
    "water-western-murrieta-ca3310036":"Western Municipal Water District — Murrieta Division water system",
    "water-western-id-a-rainbow-ca3310076":"Western Municipal Water District — ID-A Rainbow water system",
    "water-desert-water-ca3310005":"Desert Water Agency — selected drinking-water system",
    "water-fallbrook-ddw-ca3710008":"Fallbrook Public Utility District — 2024-verified DDW water system",
    "water-psm-sunny-mesa-ca2700773":"Pajaro/Sunny Mesa Community Services District — Sunny Mesa water system",
    "water-psm-normco-ca2700511":"Pajaro/Sunny Mesa Community Services District — Normco water system",
    "water-psm-vierra-estates-ca2702007":"Pajaro/Sunny Mesa Community Services District — Vierra Estates water system",
    "water-psm-springfield-ca2700771":"Pajaro/Sunny Mesa Community Services District — Springfield water system",
    "water-psm-langley-valle-pacifico-ca2701670":"Pajaro/Sunny Mesa Community Services District — Langley/Valle Pacifico water system",
    "water-psm-moss-landing-harbor-ca2701515":"Pajaro/Sunny Mesa Community Services District — Moss Landing Harbor water system",
    "water-cvwd-id8-ca3310048":"Coachella Valley Water District — I.D. No. 8 water system",
    "water-tud-wards-ferry-ca5500363":"Tuolumne Utilities District — Wards Ferry Ranches water system",
    "water-tud-ponderosa-ca5510002":"Tuolumne Utilities District — Ponderosa water system",
    "water-tud-columbia-ca5510013":"Tuolumne Utilities District — Columbia water system",
    "water-tud-peaceful-pines-ca5510021":"Tuolumne Utilities District — Peaceful Pines water system",
    "water-tud-apple-valley-estates-ca5510028":"Tuolumne Utilities District — Apple Valley Estates water system",
    "water-ccwd-wallace-ca0510019":"Calaveras County Water District — Wallace water system",
    "water-north-tahoe-main-ca3110001":"North Tahoe Public Utility District — Main water system",
    "water-north-tahoe-carnelian-woods-ca3110023":"North Tahoe Public Utility District — Carnelian Woods water system",
    "water-north-tahoe-dollar-cove-ca3110036":"North Tahoe Public Utility District — Dollar Cove water system",
    "water-tahoe-city-main-ca3110010":"Tahoe City Public Utility District — Main water system",
    "water-tahoe-city-cedars-ca3110013":"Tahoe City Public Utility District — Tahoe Cedars water system",
    "water-tahoe-city-alpine-peaks-ca3110044":"Tahoe City Public Utility District — Alpine Peaks water system",
    "water-tahoe-city-mckinney-quail-ca3110011":"Tahoe City Public Utility District — McKinney/Quail water system",
    "water-tahoe-city-rubicon-ca0910012":"Tahoe City Public Utility District — Rubicon water system",
    "water-tahoe-city-timberland-ca3100029":"Tahoe City Public Utility District — Timberland water system",
    "water-tahoe-city-madden-creek-ca3110043":"Tahoe City Public Utility District — Madden Creek water system",
    "water-tahoe-city-swiss-village-ca3110042":"Tahoe City Public Utility District — Tahoe Swiss Village water system",
    "water-lacwwd-40-pearblossom-ca1910203":"Los Angeles County Waterworks District No. 40 — Regions 24/27/33 Pearblossom water system",
    "water-lacwwd-40-rock-creek-ca1910025":"Los Angeles County Waterworks District No. 40 — Region 39 Rock Creek water system",
    "water-lacwwd-40-lake-la-ca1910005":"Los Angeles County Waterworks District No. 40 — Region 38 Lake LA water system",
    "water-lacwwd-40-nela-ca1910027":"Los Angeles County Waterworks District No. 40 — Region 35 N.E. L.A. water system",
    "water-lacwwd-36-val-verde-ca1910185":"Los Angeles County Waterworks District No. 36 — Val Verde water system",
    "water-lacwwd-37-acton-ca1910248":"Los Angeles County Waterworks District No. 37 — Acton water system",
    "water-lacwwd-21-kagel-canyon-ca1910075":"Los Angeles County Waterworks District No. 21 — Kagel Canyon water system",
    "water-city-lathrop-ca3910015":"City of Lathrop — municipal drinking-water system",
    "water-city-roseville-ca3110008":"City of Roseville — municipal drinking-water system",
    "water-city-long-beach-ca1910065":"City of Long Beach — municipal drinking-water system",
    "water-city-gonzales-ca2710007":"City of Gonzales — municipal drinking-water system",
    "water-city-folsom-main-ca3410014":"City of Folsom — Main municipal drinking-water system",
    "water-city-folsom-ashland-ca3410030":"City of Folsom — Ashland municipal drinking-water system",
    "water-city-seal-beach-ca3010041":"City of Seal Beach — municipal drinking-water system",
    "water-city-stockton-ca3910012":"City of Stockton — municipal drinking-water system",
    "water-city-san-diego-ca3710020":"City of San Diego — municipal drinking-water system",
    "water-city-rohnert-park-ca4910014":"City of Rohnert Park — municipal drinking-water system",
    "water-city-east-palo-alto-ca4110024":"City of East Palo Alto — municipal drinking-water system",
    "water-city-hayward-ca0110006":"City of Hayward — municipal drinking-water system",
    "water-city-burbank-ca1910179":"City of Burbank — municipal drinking-water system",
    "water-city-west-sacramento-ca5710003":"City of West Sacramento — municipal drinking-water system",
    "water-city-palo-alto-ca4310009":"City of Palo Alto — municipal drinking-water system",
    "water-city-fairfield-ca4810003":"City of Fairfield — municipal drinking-water system",
    "water-city-tracy-ca3910011":"City of Tracy — municipal drinking-water system",
    "water-city-los-angeles-dwp-ca1910067":"City of Los Angeles — DWP municipal drinking-water system",
    "water-city-riverside-ca3310031":"City of Riverside — municipal drinking-water system",
    "water-city-san-bernardino-ca3610039":"City of San Bernardino — municipal drinking-water system",
    "water-city-santa-rosa-ca4910009":"City of Santa Rosa — municipal drinking-water system",
    "water-city-santa-clara-ca4310012":"City of Santa Clara — municipal drinking-water system",
    "water-sacramento-suburban-ca3410001":"Sacramento Suburban Water District — drinking-water system",
    "water-city-milpitas-ca4310005":"City of Milpitas — municipal drinking-water system",
    "water-city-pleasanton-ca0110008":"City of Pleasanton — municipal drinking-water system",
    "water-city-inglewood-ca1910051":"City of Inglewood — municipal drinking-water system",
    "water-city-alhambra-ca1910001":"City of Alhambra — municipal drinking-water system",
    "water-city-azusa-ca1910007":"City of Azusa — Light and Water municipal drinking-water system",
    "water-city-dixon-ca4810009":"City of Dixon — municipal drinking-water system",
    "water-city-millbrae-ca4110018":"City of Millbrae — municipal drinking-water system",
    "water-city-signal-hill-ca1910149":"City of Signal Hill — municipal drinking-water system",
    "water-coachella-authority-ca3310007":"Coachella Water Authority — drinking-water system",
    "water-la-habra-heights-ca1910218":"La Habra Heights County Water District — drinking-water system",
    "water-cottonwood-ca4510007":"Cottonwood Water District — drinking-water system",
    "water-inyo-lone-pine-ca1410009":"Inyo County Public Works Department — Lone Pine drinking-water system",
    "water-riverside-csa122-mesa-verde-ca3310028":"Riverside County CSA #122 — Mesa Verde drinking-water system",
    "water-city-glendale-ca1910043":"City of Glendale — municipal drinking-water system",
    "water-city-garden-grove-ca3010062":"City of Garden Grove — municipal drinking-water system",
    "water-city-ventura-ca5610017":"City of Ventura — municipal drinking-water system",
    "water-city-redding-ca4510005":"City of Redding — municipal drinking-water system",
    "water-city-petaluma-ca4910006":"City of Petaluma — municipal drinking-water system",
    "water-city-davis-ca5710001":"City of Davis — municipal drinking-water system",
    "water-city-san-jose-evg-edv-coy-ca4310020":"City of San Jose — EVG/EDV/COY municipal drinking-water system",
    "water-city-san-jose-nsj-alviso-ca4310019":"City of San Jose — NSJ/Alviso municipal drinking-water system",
    "water-city-corona-ca3310037":"City of Corona — municipal drinking-water system",
    "water-city-redwood-city-ca4110022":"City of Redwood City — municipal drinking-water system",
    "water-city-rialto-ca3610038":"City of Rialto — municipal drinking-water system",
    "water-city-chino-ca3610012":"City of Chino — municipal drinking-water system",
    "water-city-watsonville-ca4410011":"City of Watsonville — municipal drinking-water system",
    "water-city-upland-ca3610050":"City of Upland — municipal drinking-water system",
    "water-city-yuba-city-ca5110002":"City of Yuba City — municipal drinking-water system",
    "water-city-burlingame-ca4110003":"City of Burlingame — municipal drinking-water system",
    "water-city-norco-ca3310025":"City of Norco — municipal drinking-water system",
    "water-monte-vista-ca3610029":"Monte Vista Water District — drinking-water system",
    "water-sweetwater-springs-guerneville-ca4910004":"Sweetwater Springs County Water District — Guerneville drinking-water system",
    "water-sweetwater-springs-monte-rio-ca4910028":"Sweetwater Springs County Water District — Monte Rio drinking-water system",
    "water-pcwa-monte-vista-ca3110124":"Placer County Water Agency — Monte Vista drinking-water system",
    "water-ebmud-camanche-south-shore-ca0510012":"East Bay Municipal Utility District — Camanche South Shore drinking-water system",
    "water-vcwwd-1-moorpark-ca5610018":"Ventura County Waterworks District No. 1 — Moorpark drinking-water system",
    "water-vcwwd-38-lake-sherwood-ca5610069":"Ventura County Waterworks District No. 38 — Lake Sherwood drinking-water system",
    "water-vcwwd-17-bell-canyon-ca5610003":"Ventura County Waterworks District No. 17 — Bell Canyon drinking-water system",
  });
  const retailModes = Object.freeze({
    'retail-mwdoc-moulton-niguel-oid38':'Moulton Niguel Water District',
    'retail-mwdoc-santa-margarita-oid34':'Santa Margarita Water District',
  });
  const isRetailMode = mode => Object.hasOwn(retailModes,mode);
  const isWaterMode = mode => Object.hasOwn(waterModes,mode)||isRetailMode(mode);
  const waterLabel = mode => isRetailMode(mode)?retailModes[mode]:waterModes[mode];
  const retailDate = 'Dec 8, 2022 source last-data-edit';
  const retailPendingDisclaimer = 'MWDOC-published regional retail water service-area snapshot — Dec 8, 2022 last-data-edit, not an effective date. Not a DDW Verified record or legal boundary. No current service, parcel connection, wastewater, wholesale or fee conclusion.';
  const waterNoMapStatus = id => isRetailMode(id)?'Reviewed MWDOC source bytes; map unavailable. '+retailDate+'. No service or fee conclusion.':'Selected source verified; map unavailable. No service availability or fee conclusion.';
  const waterPendingLabel = id => waterLabel(id)+(isRetailMode(id)?' — MWDOC regional retail source verification pending, no reviewed outline displayed.':' view; source verification pending, no verified outline displayed.');
  const waterLoads = new Map(), waterData = new Map(), waterSources = new Set();
  let waterModuleLoad = null, waterModuleAttempts = 0, retailModuleLoad = null, retailModuleAttempts = 0;
  const reviewedSources = new Set(['reviewed-rainbow-district-boundary','fallbrook-2019-district','fallbrook-2019-sewer',...Object.keys(waterModes),...Object.keys(retailModes)]);
  const mapLabel = text => $('map').setAttribute('aria-label',text);
  const clearBoundaryRender = () => { if(boundaryRender)clearTimeout(boundaryRender.timer); boundaryRender=null; };
  function confirmBoundaryRender(current) {
    const job=boundaryRender;
    if(!job||map!==current||job.mode!==mapMode||job.revision!==districtRevision)return;
    try {
      if(!job.ids.every(id=>current.getLayer(id+'-outline')&&current.getLayoutProperty(id+'-outline','visibility')==='visible'&&current.isSourceLoaded(id)&&current.queryRenderedFeatures({layers:[id+'-outline']}).length>0))return;
      clearBoundaryRender();
      if(job.mode==='district'){
        $('district-status').textContent='Reviewed district jurisdiction boundary. Map clicks do not perform fee or parcel lookups.';
        mapLabel('Rainbow district jurisdiction boundary displayed, not a water or sewer service map. No parcel lookup.');
      } else if(isWaterMode(job.mode)) {
        $('water-status').textContent=isRetailMode(job.mode)?'MWDOC-published regional retail water service-area snapshot displayed — '+retailDate+'. Not a DDW Verified record; no service or fee conclusion.':'Verified selected drinking-water source snapshot displayed. No service availability or fee conclusion.';
        $('water-legend').hidden=false;
        mapLabel(waterLabel(job.mode)+(isRetailMode(job.mode)?' MWDOC regional retail water source snapshot displayed; '+retailDate+'; no parcel lookup or fee conclusion.':' drinking-water service-area snapshot displayed; no parcel lookup or fee conclusion.'));
      } else {
        $('history-status').textContent='Verified historical provider map (2019 layer edit dates). No current service or fee conclusion.';
        $('history-legend').hidden=false;
        mapLabel('Fallbrook historical district and sewer district outlines displayed, not current service or fee coverage.');
      }
    } catch { noMap(); }
  }
  function waitForBoundaryRender(mode,ids) {
    clearBoundaryRender();const current=map;
    boundaryRender={mode,ids,revision:districtRevision,timer:setTimeout(()=>{
      if(boundaryRender?.mode===mode&&mapMode===mode&&map===current&&boundaryRender.revision===districtRevision)noMap();
    },12000)};
    if(mode==='district'){
      $('district-status').textContent='Reviewed jurisdiction source verified; rendering district outline…';
      mapLabel('Rainbow district source verified; outline rendering pending. No parcel lookup.');
    } else if(isWaterMode(mode)) {
      $('water-status').textContent=isRetailMode(mode)?'Reviewed MWDOC source bytes; rendering dated regional retail outline… No parcel lookup.':'Selected source verified; rendering drinking-water snapshot outline…';$('water-legend').hidden=true;
      mapLabel(waterLabel(mode)+(isRetailMode(mode)?' MWDOC regional retail source bytes reviewed; outline rendering pending. No parcel lookup.':' source verified; outline rendering pending. No parcel lookup.'));
    } else {
      $('history-status').textContent='Historical source verified; rendering district outlines…';$('history-legend').hidden=true;
      mapLabel('Fallbrook historical sources verified; outline rendering pending. No parcel lookup.');
    }
    confirmBoundaryRender(current);
  }
  function paint(feature) {
    overlay = {type:'FeatureCollection',features:feature ?
      [{type:'Feature',properties:{},geometry:feature.geometry}] : []};
    if (!mapReady || !map) return;
    try { map.getSource('selected')?.setData(overlay); }
    catch { noMap(); }
  }
  function mapFallback() {
    $('map').textContent = mapMode === 'district' ?
      'Street map unavailable. See the district panel for source verification and overlap status.' : mapMode === 'fallbrook' ?
      'Street map unavailable. See the historical panel for source verification status.' : isWaterMode(mapMode) ?
      (isRetailMode(mapMode)?'Street map unavailable. See the MWDOC regional retail snapshot panel for source review status.':'Street map unavailable. See the drinking-water snapshot panel for source verification status.') :
      mapMode==='ventura'?'Street map unavailable; enter Ventura coordinates or APN.':mapMode==='statewide'?'Street map unavailable; enter coordinates in the context panel.':isCityEstimate(mapMode) ? 'Street map unavailable; enter coordinates in the city panel.' : 'Street map unavailable. Enter coordinates to look up an Oakland location.';
    mapLabel(mapMode==='district'?'Street map unavailable; no Rainbow outline displayed. See district panel.':mapMode==='fallbrook'?'Street map unavailable; no Fallbrook outlines displayed. See historical panel.':isWaterMode(mapMode)?'Street map unavailable; no '+waterLabel(mapMode)+(isRetailMode(mapMode)?' MWDOC regional retail outline displayed. See snapshot panel.':' drinking-water outline displayed. See snapshot panel.'):mapMode==='ventura'?'Street map unavailable; enter Ventura coordinates or APN.':mapMode==='statewide'?'Street map unavailable; enter context coordinates.':isCityEstimate(mapMode)?'Street map unavailable; enter coordinates in the city panel.':'Street map unavailable; enter Oakland coordinates in the panel.');
  }
  function noMap() {
    // Clear state before removal: an error event emitted during teardown must
    // not remove the same map again. The coordinate-only resolver still works.
    const old = map;
    const oldMarker = marker;
    map = marker = null;
    mapReady = false; clearBoundaryRender();
    districtSource = null; historySources = [];waterSources.clear();
    $('history-legend').hidden=true;$('water-legend').hidden=true;
    if ($('context-legend')){$('context-legend').hidden=true;$('context-zoom').hidden=true;}
    try { oldMarker?.remove(); } catch { /* map already gone */ }
    try { old?.remove(); } catch { /* map already gone */ }
    mapFallback();
    if (mapMode === 'fallbrook' && historyData) { $('history-details').hidden=false; $('history-status').textContent = 'Historical source verified; map unavailable. No current service or fee conclusion.'; }
    if (mapMode === 'district' && districtData)
      $('district-status').textContent = 'District source verified; map unavailable. No service or fee conclusion.';
    if (isWaterMode(mapMode) && waterData.has(mapMode)) {
      showWaterProof(waterData.get(mapMode).proof);
      $('water-status').textContent=waterNoMapStatus(mapMode);
    }
  }
  function startMap() {
    try {
      const current = new maplibregl.Map({container:'map',style:'https://tiles.openfreemap.org/styles/positron',
        ...oaklandView,maxZoom:19,renderWorldCopies:false});
      map = current;
      current.addControl(new maplibregl.NavigationControl(),'top-right');
      current.on('load', () => {
        if (map !== current) return;
        try {
          current.addSource('selected',{type:'geojson',data:overlay});
          current.addLayer({id:'parcel-fill', type:'fill', source:'selected',
            paint:{'fill-color':'#e3a32f','fill-opacity':0.32}});
          current.addLayer({id:'parcel-outline',type:'line',source:'selected',
            paint:{'line-color':'#b27305','line-width':3}});
          if (typeof bindMapTheme === 'function') bindMapTheme(current);
          if($('context-panel')){
            current.addSource('context-selected',{type:'geojson',data:contextGeometry});
            current.addLayer({id:'context-county-line',type:'line',source:'context-selected',filter:['==',['get','kind'],'county'],paint:{'line-color':'#7c5a9e','line-width':2,'line-dasharray':[5,3]}});
            current.addLayer({id:'context-city-line',type:'line',source:'context-selected',filter:['==',['get','kind'],'city'],paint:{'line-color':'#13776f','line-width':3,'line-dasharray':[3,2]}});
          }
          if (CHICO) {
            for(const [mode,entry] of Object.entries(CHICO)){
              current.addSource(mode+'-city',{type:'geojson',data:entry.boundary});
              current.addLayer({id:mode+'-city-outline',type:'line',source:mode+'-city',layout:{visibility:mapMode===mode?'visible':'none'},paint:{'line-color':'#155f59','line-width':2,'line-dasharray':[3,2]}});
            }
            if(activeCity())current.jumpTo({center:activeCity().scenario.geometry.inside_lnglat,zoom:12});
            if(mapMode==='statewide')current.jumpTo({center:[-119.7,37.2],zoom:5});
            if(mapMode==='ventura')current.jumpTo({center:[-119.23635,34.2641],zoom:12});
          }
          mapReady = true;
          paintContext();
          if (mapMode === 'district') displayDistrictLayer();
          if (mapMode === 'fallbrook') displayHistoryLayer();
          if (isWaterMode(mapMode)) displayWaterLayer(mapMode);
        } catch { noMap(); }
      });
      current.on('render',()=>confirmBoundaryRender(current));
      current.on('idle',()=>confirmBoundaryRender(current));
      current.on('click',e => { if (map === current && mapMode === 'oakland') lookup(e.lngLat.lng,e.lngLat.lat); else if(map === current && isCityEstimate(mapMode)) chicoLookup(e.lngLat.lng,e.lngLat.lat); else if(map===current && mapMode==='statewide') contextLookup(e.lngLat.lng,e.lngLat.lat); else if(map===current && mapMode==='ventura') venturaLookup({point:[e.lngLat.lng,e.lngLat.lat]}); });
      current.on('error',e => {
        if(map!==current)return;
        // Basemap tiles may fail independently. A reviewed GeoJSON source
        // failure cannot leave a visible or cached supposedly verified layer.
        const sourceId=e?.sourceId||e?.source?.id;
        if(reviewedSources.has(sourceId)||estimateModes.some(mode=>sourceId===mode+'-city')||sourceId==='context-selected'){noMap();return;}
        if (!mapReady && !sourceId && !e.tile && !current.isStyleLoaded()) noMap();
      });
    } catch { noMap(); }
  }
  async function districtBytes(path) {
    const r = await fetch(assetPath(path),{mode:'same-origin',credentials:'omit',redirect:'error',
      referrerPolicy:'no-referrer',signal:AbortSignal.timeout(12000)});
    if (!r.ok) throw new Error('District source unavailable');
    return new Uint8Array(await r.arrayBuffer());
  }
  function getDistrict() {
    // A fast district→Oakland→district switch must share the same in-flight
    // verification. Rejected requests are not cached; Retry starts a new one.
    if (!districtLoad) districtLoad = (async () => {
      // A browser may cache a rejected module fetch for this document.
      // Only explicit retry after failure attempts a new module URL; a data
      // failure reuses the already loaded module.
      if (!districtModule) {
        const suffix = districtModuleAttempts++ ? '?retry=' + districtModuleAttempts : '';
        districtModule = await import((ASSET_PATHS ? assetPath('/district-overlay.mjs') : './district-overlay.mjs') + suffix);
      }
      const mod = districtModule;
      const [geometry,overlaps] = await Promise.all([districtBytes('/rainbow-district.geojson'),districtBytes('/rainbow-place-intersections.json')]);
      const proof = await mod.loadDistrictOverlay(geometry,overlaps);
      districtData = {proof,addDistrictOverlay:mod.addDistrictOverlay};
      return districtData;
    })().catch(error => {
      districtLoad = null;
      throw error;
    });
    return districtLoad;
  }
  function displayDistrictLayer() {
    if (mapMode !== 'district' || !map || !mapReady || !districtData) return;
    try {
      if (!districtSource) districtSource = districtData.addDistrictOverlay(map,districtData.proof);
      map.setLayoutProperty(districtSource+'-outline','visibility','visible');
      map.fitBounds(districtData.proof.source.bounds,{padding:28,maxZoom:11,duration:0});
      waitForBoundaryRender('district',[districtSource]);
    } catch {
      // If a source/layer API partially failed, abandon the map rather than
      // displaying a stale or unlabeled jurisdiction with the Oakland panel.
      noMap();
    }
  }
  async function loadDistrictPanel() {
    const seq = ++districtRevision;
    clearBoundaryRender();
    $('district-status').textContent = 'Checking the reviewed district boundary…';
    if(map)mapLabel('Rainbow district view; boundary verification pending, no verified outline displayed.');
    $('district-disclaimer').textContent = 'Geographic overlap does not establish service, fee applicability or an assessment.';
    $('district-overlaps').replaceChildren();
    $('district-retry').hidden = true;
    try {
      const {proof} = await getDistrict();
      if (seq !== districtRevision || mapMode !== 'district') return;
      $('district-disclaimer').textContent = proof.disclaimer;
      for (const row of proof.overlap) {
        const li=document.createElement('li');
        const kind=row.areaKind==='incorporated_municipality'?'incorporated municipality':'census-designated place (not a municipality)';
        li.textContent=row.name+' · '+kind+' · '+row.areaSquareMiles.toLocaleString('en-US',{maximumFractionDigits:4})+
          ' sq mi · '+(row.relation==='edge_review'?'edge contact; review, not fee overlap':'area intersection (jurisdiction only)');
        $('district-overlaps').append(li);
      }
      $('district-status').textContent = !map ? 'District source verified; map unavailable. No service or fee conclusion.' :
        'Reviewed jurisdiction source verified; waiting for the street map. Map clicks do not perform fee or parcel lookups.';
      if(map&&!mapReady)mapLabel('Rainbow district source verified; map loading, no outline displayed.');
      displayDistrictLayer();
    } catch {
      if (seq !== districtRevision || mapMode !== 'district') return;
      $('district-status').textContent = 'District boundary unavailable or unverified. No service or fee conclusion.';
      if(map)mapLabel('Rainbow boundary unavailable or unverified; no district outline displayed.');
      $('district-retry').hidden = false;
    }
  }
  function getHistory() {
    if (!historyLoad) historyLoad = (async () => {
      if (!historyModule) historyModule = await import((ASSET_PATHS ? assetPath('/fallbrook-history.mjs') : './fallbrook-history.mjs') + (historyAttempts++ ? '?retry=' + historyAttempts : ''));
      const bytes = await Promise.all(historyModule.SOURCES.map(s => districtBytes('/'+s.id+'.geojson')));
      historyData = await historyModule.verifyFallbrook(bytes);
      return historyData;
    })().catch(e => { historyLoad = null; throw e; });
    return historyLoad;
  }
  function displayHistoryLayer() {
    if (mapMode !== 'fallbrook' || !map || !mapReady || !historyData) return;
    try {
      if (!historySources.length) historySources = historyModule.registerFallbrook(map,historyData);
      for (const id of historySources) map.setLayoutProperty(id+'-outline','visibility','visible');
      map.fitBounds(historyModule.BOUNDS,{padding:28,maxZoom:11,duration:0});
      waitForBoundaryRender('fallbrook',historySources);
    } catch { noMap(); }
  }
  async function loadHistoryPanel() {
    const seq=++districtRevision;
    clearBoundaryRender();$('history-details').hidden=true;$('history-legend').hidden=true;
    $('history-status').textContent='Checking historical boundary sources…';
    if(map)mapLabel('Fallbrook historical view; boundary verification pending, no verified outlines displayed.');
    $('history-retry').hidden=true;
    try {
      await getHistory();
      if(seq!==districtRevision || mapMode!=='fallbrook')return;
      $('history-details').hidden=false;
      $('history-status').textContent='Historical source verified; waiting for the street map. No current service or fee conclusion.';
      if(!map) $('history-status').textContent='Historical source verified; map unavailable. No current service or fee conclusion.';
      else if(!mapReady)mapLabel('Fallbrook historical sources verified; map loading, no outlines displayed.');
      displayHistoryLayer();
    } catch {
      if(seq!==districtRevision || mapMode!=='fallbrook')return;
      $('history-status').textContent='Historical boundary unavailable or unverified. No current service or fee conclusion.';
      if(map)mapLabel('Fallbrook historical boundary unavailable or unverified; no outlines displayed.');
      $('history-details').hidden=true;$('history-legend').hidden=true;
      $('history-retry').hidden=false;
    }
  }
  function getWaterModule(id) {
    if(isRetailMode(id)){
      if(!retailModuleLoad)retailModuleLoad=import((ASSET_PATHS?assetPath('/retail-water-snapshots.mjs'):'./retail-water-snapshots.mjs')+(retailModuleAttempts++?'?retry='+retailModuleAttempts:'')).catch(e=>{retailModuleLoad=null;throw e;});
      return retailModuleLoad;
    }
    if(!waterModuleLoad)waterModuleLoad=import((ASSET_PATHS?assetPath('/water-service-snapshots.mjs'):'./water-service-snapshots.mjs')+(waterModuleAttempts++?'?retry='+waterModuleAttempts:'')).catch(e=>{waterModuleLoad=null;throw e;});
    return waterModuleLoad;
  }
  function getWater(id){
    if(!isWaterMode(id))return Promise.reject(Error('Unreviewed water snapshot'));
    if(!waterLoads.has(id))waterLoads.set(id,(async()=>{
      const retail=isRetailMode(id),mod=await getWaterModule(id);
      const [geometry,overlaps]=await Promise.all([districtBytes('/'+id+'.geojson'),districtBytes(retail?'/retail-water-place-overlaps.json':'/water-service-place-overlaps.json')]);
      const proof=retail?await mod.verifyRetailSnapshot(id,geometry,overlaps):await mod.verifyWaterSnapshot(id,geometry,overlaps);
      if(proof.source.id!==id||(retail?proof.source.source_kind!=='regional_published_retail_water_service_area':Object.hasOwn(proof.source,'source_kind')))throw Error('Unexpected source kind');
      const entry={proof,register:retail?mod.registerRetailSnapshot:mod.registerWaterSnapshot};waterData.set(id,entry);return entry;
    })().catch(e=>{waterLoads.delete(id);throw e;}));
    return waterLoads.get(id);
  }
  function clearWaterPanel(){
    $('water-details').hidden=true;$('water-legend').hidden=true;$('water-overlaps').replaceChildren();$('water-overlaps-empty').hidden=true;
    $('water-meta').textContent='';$('water-source').setAttribute('href','');$('water-metadata-source').setAttribute('href','');
  }
  function setWaterKind(id){
    const retail=isRetailMode(id);
    $('water-kind').textContent=retail?'MWDOC · DATED REGIONAL RETAIL WATER SNAPSHOT':'DRINKING WATER · REVIEWED RECORD SNAPSHOT';
    $('water-panel').setAttribute('aria-label',retail?'MWDOC-published regional retail water service-area snapshot':'Selected drinking-water service-area snapshot');
    $('water-source').textContent=retail?'Exact MWDOC source query':'Exact state source query';
    $('water-metadata-source').textContent=retail?'MWDOC layer metadata':'Source metadata';
    $('water-legend').textContent=retail?'Dashed outline: MWDOC regional retail water source snapshot (Dec 8, 2022 last-data-edit), not a legal or confirmed parcel service boundary.':'Dashed outline: selected drinking-water source snapshot only, not a legal or confirmed parcel service boundary.';
    $('water-disclaimer').textContent=retail?retailPendingDisclaimer:'Selected verified drinking-water service-area records from the statewide dataset. A geographic overlap does not establish service availability or fee liability.';
  }
  function showWaterProof(proof){
    const s=proof.source,retail=isRetailMode(s.id);
    setWaterKind(s.id);
    $('water-title').textContent=s.label;
    $('water-meta').textContent=retail?'MWDOC-published regional retail water service-area snapshot · OID '+s.objectId+' · '+s.areaSqmi.toLocaleString('en-US',{maximumFractionDigits:3})+' sq mi mapped area. Source last data edit Dec 8, 2022; snapshot retrieved '+s.retrievedUtc.slice(0,10)+' (UTC). Source dates, not effective or verified current service dates.':'DDW system '+s.pwsid+' · Water Service Area record · '+s.areaSqmi.toLocaleString('en-US',{maximumFractionDigits:3})+' sq mi mapped area. Source verified '+s.verifiedUtc.slice(0,10)+'; edited '+s.lastEditedUtc.slice(0,10)+'; snapshot retrieved '+s.retrievedUtc.slice(0,10)+' (UTC dates). These are record dates, not effective legal dates.'+(s.precisionNote?' '+s.precisionNote:'');
    $('water-disclaimer').textContent=proof.disclaimer;
    $('water-source').setAttribute('href',s.sourceUrl);
    $('water-metadata-source').setAttribute('href',retail?s.metadataUrl:'https://gispublic.waterboards.ca.gov/portal/sharing/rest/content/items/fbba842bf134497c9d611ad506ec48cc/info/metadata/metadata.xml?format=default&output=html');
    $('water-overlaps').replaceChildren();
    $('water-overlaps-empty').hidden=proof.places.length!==0;
    for(const place of proof.places){
      const li=document.createElement('li');
      li.textContent=place.name+' · '+place.place_kind+' · '+(place.area_sqmi<.0001?'<0.0001':place.area_sqmi.toLocaleString('en-US',{maximumFractionDigits:4}))+' sq mi · '+(place.edge_contact_review?'edge contact; review, not fee overlap':'geometric area intersection only');
      $('water-overlaps').append(li);
    }
    $('water-details').hidden=false;
  }
  function displayWaterLayer(id){
    if(mapMode!==id||!map||!mapReady||!waterData.has(id))return;
    try{
      const {proof,register}=waterData.get(id);
      if(!waterSources.has(id)){if(register(map,proof)!==id)throw Error('Unexpected water source');waterSources.add(id);}
      map.setLayoutProperty(id+'-outline','visibility','visible');
      map.fitBounds(proof.source.bounds,{padding:28,maxZoom:11,duration:0});
      waitForBoundaryRender(id,[id]);
    }catch{noMap();}
  }
  async function loadWaterPanel(id){
    const seq=++districtRevision;
    clearBoundaryRender();clearWaterPanel();
    setWaterKind(id);
    $('water-title').textContent=waterLabel(id);$('water-status').textContent=isRetailMode(id)?'Checking MWDOC-published regional retail water source snapshot — '+retailDate+'…':'Checking selected drinking-water source snapshot…';
    $('water-retry').hidden=true;
    if(map)mapLabel(waterPendingLabel(id));
    try{
      const {proof}=await getWater(id);
      if(seq!==districtRevision||mapMode!==id)return;
      showWaterProof(proof);
      $('water-status').textContent=!map?waterNoMapStatus(id):isRetailMode(id)?'Reviewed MWDOC source bytes; waiting for the street map. No parcel lookup.':'Selected source verified; waiting for the street map. No parcel lookup.';
      if(map&&!mapReady)mapLabel(waterLabel(id)+(isRetailMode(id)?' MWDOC source bytes reviewed; map loading, no outline displayed.':' source verified; map loading, no outline displayed.'));
      displayWaterLayer(id);
    }catch{
      if(seq!==districtRevision||mapMode!==id)return;
      clearWaterPanel();$('water-status').textContent=isRetailMode(id)?'Selected MWDOC regional retail source unavailable or unreviewed. No service or fee conclusion.':'Selected drinking-water source unavailable or unverified. No service availability or fee conclusion.';
      if(map)mapLabel(waterLabel(id)+(isRetailMode(id)?' MWDOC regional retail source unavailable or unreviewed; no retail outline displayed.':' source unavailable or unverified; no water outline displayed.'));
      $('water-retry').hidden=false;
    }
  }
  function changeMapMode(mode) {
    if ((!['oakland','district','fallbrook','statewide','ventura'].includes(mode)&&!isWaterMode(mode)&&!isCityEstimate(mode)) || mode === mapMode) return;
    districtRevision++; clearBoundaryRender(); contextReset(); venturaReset();
    $('history-details').hidden=true;$('history-legend').hidden=true;clearWaterPanel();
    reset(); // Abort pending Oakland lookups and clear previous calculation.
    mapMode = mode;
    $('oakland-panel').hidden = mode !== 'oakland';
    if($('context-panel'))$('context-panel').hidden=mode!=='statewide';
    if($('ventura-panel'))$('ventura-panel').hidden=mode!=='ventura';
    if ($('chico-panel')) { $('chico-panel').hidden = !isCityEstimate(mode); if(isCityEstimate(mode)) initCityPanel(); else chicoReset(); }
    $('district-panel').hidden = mode !== 'district';
    $('history-panel').hidden = mode !== 'fallbrook';
    $('water-panel').hidden = !isWaterMode(mode);
    mapLabel(mode === 'district' ?
      'Rainbow district view; boundary verification pending, no verified outline displayed.' : mode === 'fallbrook' ? 'Fallbrook historical view; boundary verification pending, no verified outlines displayed.' : isWaterMode(mode)?waterPendingLabel(mode):
      mode==='ventura'?'Ventura: choose one public GIS point or enter a parcel number.':mode==='statewide'?'California geographic context: click a point, or enter coordinates.':isCityEstimate(mode) ? activeCity()?.scenario.geometry.name+': click a point to check the approximate city outline.' : 'Interactive street map. Click a location to look up public Oakland parcel boundaries.');
    if (!map) mapFallback();
    if (map && mapReady) {
      try {
        if (districtSource) map.setLayoutProperty(districtSource+'-outline','visibility','none');
        for (const id of historySources) map.setLayoutProperty(id+'-outline','visibility','none');
        for (const id of waterSources) map.setLayoutProperty(id+'-outline','visibility','none');
        if(CHICO)for(const key of estimateModes)map.setLayoutProperty(key+'-city-outline','visibility', mode===key?'visible':'none');
        if(mode==='oakland')map.jumpTo(oaklandView);
        if(activeCity())map.jumpTo({center:activeCity().scenario.geometry.inside_lnglat,zoom:12});
        if(mode==='statewide')map.jumpTo({center:[-119.7,37.2],zoom:5});
        if(mode==='ventura')map.jumpTo({center:[-119.23635,34.2641],zoom:12});
      } catch { noMap(); }
    }
    if(mode==='oakland'||isCityEstimate(mode)||mode==='statewide'||mode==='ventura')return;
    if(mode==='fallbrook')void loadHistoryPanel();
    else if(isWaterMode(mode))void loadWaterPanel(mode);
    else void loadDistrictPanel();
  }
  let contextRevision=0,contextModule,contextIndex,contextModuleAttempts=0,contextBounds=null;
  let contextGeometry={type:'FeatureCollection',features:[]};
  function paintContext(){
    if(!$('context-legend'))return;
    $('context-legend').hidden=true;$('context-zoom').hidden=true;
    if(!map||!mapReady||mapMode!=='statewide')return;
    try{
      const source=map.getSource('context-selected');
      if(!source)return;
      source.setData(contextGeometry);
      const visible=contextGeometry.features.length>0;
      $('context-legend').hidden=!visible;
      $('context-city-legend').hidden=!contextGeometry.features.some(f=>f.properties.kind==='city');
      $('context-county-legend').hidden=!contextGeometry.features.some(f=>f.properties.kind==='county');
      $('context-zoom').hidden=!visible||!contextBounds;
    }catch{noMap();}
  }
  const contextSHA='6a31a1ce816b1e4bb3f37125523673a50d18acccf276ac174019410b540b3346';
  function contextReset(){
    contextRevision++;
    contextBounds=null; contextGeometry={type:'FeatureCollection',features:[]};
    if(!$('context-panel'))return;
    paintContext();
    $('context-status').textContent='Choose a California point.';
    $('context-results').replaceChildren();$('context-estimate').hidden=true;
    if(mapMode==='statewide'){try {marker?.remove();}catch{noMap();}marker=null;}
  }
  async function contextLookup(lng,lat){
    if(mapMode!=='statewide')return;
    contextReset();const seq=contextRevision,point=[lng,lat];
    if(!point.every(Number.isFinite)||Math.abs(lng)>180||Math.abs(lat)>90){$('context-status').textContent='Enter valid longitude and latitude.';return;}
    $('context-lng').value=lng.toFixed(8);$('context-lat').value=lat.toFixed(8);
    if(map)try{marker=new maplibregl.Marker({color:'#155f59'}).setLngLat(point).addTo(map);if(!map.getBounds().contains(point))map.easeTo({center:point,zoom:9});}catch{noMap();}
    $('context-status').textContent='Checking source-bound city and county boundaries...';
    try{
      if(!contextModule){
        const retry=contextModuleAttempts++?'?retry='+contextModuleAttempts:'';
        contextModule=await import((ASSET_PATHS?assetPath('/municipal-context.mjs'):'./municipal-context.mjs')+retry);
      }
      if(!contextIndex)contextIndex=await contextModule.verifiedJSON(await districtBytes('/municipal-context-index.json'),contextSHA,35215);
      const known=new Set(contextIndex.counties.map(c=>c.asset.file));
      const result=await contextModule.lookupMunicipalContext(contextIndex,point,async file=>{
        if(!known.has(file))throw Error('Unreviewed context asset');
        return districtBytes('/'+file);
      });
      if(seq!==contextRevision||mapMode!=='statewide')return;
      $('context-status').textContent=result.reason;
      // Only independently resolved city/county geometries from verified
      // partition bytes. Near-city-boundary results carry county only.
      contextGeometry={type:'FeatureCollection',features:[result.county,result.city].filter(Boolean).map(entry=>({type:'Feature',properties:{kind:entry.kind},geometry:entry.geometry}))};
      contextBounds=(result.city||result.county)?.bbox || null;
      paintContext();
      for(const entry of [result.city,result.county]){
        if(!entry)continue;
        const heading=document.createElement('h2');heading.textContent=entry.name;$('context-results').append(heading);
        const body=document.createElement('p');body.textContent=entry.schedule_links?.length?'Recorded schedule source(s), not verified applicability or completeness.':'No matched schedule source in the pinned index. Unknown, not zero.';$('context-results').append(body);
        for(const link of entry.schedule_links||[]){
          const url=new URL(link.url);if(url.origin!=='https://mfa.amyc.us'||url.pathname!=='/'||url.searchParams.get('view')!=='schedules'||url.searchParams.get('scagency')!==link.agency)continue;
          const a=document.createElement('a');a.href=url.href;a.textContent=link.agency+' schedules';$('context-results').append(a,document.createElement('br'));
        }
      }
      const cityKey=result.status==='context'&&result.city?(result.city.geoid==='0653000'?'oakland':result.city.geoid==='0665042'?'ventura':Object.keys(CHICO||{}).find(key=>CHICO[key].scenario.geoid===result.city.geoid)):null;
      if(cityKey){
        const btn=$('context-estimate');btn.hidden=false;btn.textContent=cityKey==='ventura'?'Look up observed Ventura permit fee entries':'Explore selected '+result.city.name+' impact-fee estimate';
        // Search results may not contain the selected city. Clear filter first,
        // then dispatch the regular mode change to preserve the actual state.
        btn.onclick=()=>{const search=$('map-search');if(search){search.value='';search.dispatchEvent(new Event('input'));}$('map-mode').value=cityKey;$('map-mode').dispatchEvent(new Event('change'));if(cityKey==='oakland')lookup(...point);else if(cityKey==='ventura')venturaLookup({point});else chicoLookup(...point);};
      }
    }catch{
      if(seq===contextRevision&&mapMode==='statewide')$('context-status').textContent='Boundary source unavailable or unverified; no city or county determined. Retry point lookup.';
    }
  }
  if($('context-panel')){
    $('context-zoom').onclick=()=>{if(map&&contextBounds)try{map.fitBounds([[contextBounds[0],contextBounds[1]],[contextBounds[2],contextBounds[3]]],{padding:32,maxZoom:14,duration:0});}catch{noMap();}};
    $('context-locate').onclick=()=>contextLookup($('context-lng').valueAsNumber,$('context-lat').valueAsNumber);
    for(const id of ['context-lng','context-lat'])$(id).addEventListener('input',contextReset);
  }
  let venturaRevision=0,venturaModule,venturaAttempts=0,venturaResult=null;
  function venturaReset(){
    venturaRevision++;venturaResult=null;
    if(!$('ventura-panel'))return;
    $('ventura-status').textContent='Select one Ventura point or enter an APN.';
    $('ventura-parcel').textContent='No parcel selected';
    $('ventura-results').replaceChildren();$('ventura-sources').replaceChildren();$('ventura-count').textContent='';
    $('ventura-results-panel').hidden=true;
    if(mapMode==='ventura'){try{marker?.remove();}catch{noMap();}marker=null;}
  }
  function permitIssue(value){
    // City uses integer YYYYMMDD, not a fee assessment or payment date.
    const raw=String(value??'');
    if(!/^[12][0-9]{7}$/.test(raw))return 'Unknown';
    const date=raw.slice(0,4)+'-'+raw.slice(4,6)+'-'+raw.slice(6);
    const parsed=new Date(date+'T00:00:00Z');return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===date?date:'Unknown';
  }
  function venturaRender(){
    if(!venturaResult||!$('ventura-panel'))return;
    const q=$('ventura-filter').value.trim().toLowerCase();
    const rows=venturaResult.lines.filter(line=>(line.feeName+' '+line.permitNumber+' '+line.permitType).toLowerCase().includes(q));
    const sort=$('ventura-sort').value;
    if(sort==='high'||sort==='low')rows.sort((a,b)=>(sort==='high'?b.assessedCents-a.assessedCents:a.assessedCents-b.assessedCents)||a.feeID-b.feeID);
    const table=$('ventura-results');table.replaceChildren();
    for(const line of rows){
      const r=table.insertRow();
      for(const value of [line.feeName,money(line.assessedCents),line.permitNumber,line.permitType,permitIssue(line.permitIssuedDate)])r.insertCell().textContent=value;
      const link=document.createElement('a');link.href='https://map.cityofventura.net/arcgis/rest/services/CityShift/EnerGovEnt/MapServer/2/query?'+new URLSearchParams({where:'FID = '+line.feeID,outFields:'FID,FEENAME,FEEAMOUNT,PERMITNUM',returnGeometry:'false',f:'json'});link.target='_blank';link.rel='noopener noreferrer';link.textContent='Fee source';
      r.insertCell().append(link);
    }
    $('ventura-count').textContent=rows.length+' of '+venturaResult.lines.length+' observed fee entries (not the parcel total)';
  }
  async function venturaLookup(input){
    if(mapMode!=='ventura')return;
    venturaReset();const seq=venturaRevision;
    if(input.point){
      const [lng,lat]=input.point;
      if(!input.point.every(Number.isFinite)){ $('ventura-status').textContent='Enter valid coordinates.';return;}
      $('ventura-lng').value=lng.toFixed(8);$('ventura-lat').value=lat.toFixed(8);$('ventura-apn').value='';
      if(map)try{marker=new maplibregl.Marker({color:'#155f59'}).setLngLat(input.point).addTo(map);if(!map.getBounds().contains(input.point))map.easeTo({center:input.point,zoom:15});}catch{noMap();}
    }
    $('ventura-status').textContent='Querying exact public city parcel, permit and fee records...';
    try{
      if(!venturaModule){const retry=venturaAttempts++?'?retry='+venturaAttempts:'';venturaModule=await import((ASSET_PATHS?assetPath('/ventura-observed.mjs'):'./ventura-observed.mjs')+retry);}
      const r=await venturaModule.venturaObserved(input);
      if(seq!==venturaRevision||mapMode!=='ventura')return;
      $('ventura-parcel').textContent=r.apn?'Observed city GIS parcel '+r.apn:'No unique parcel selected';
      $('ventura-status').textContent=({'observed-fees':'Observed fee entries returned from the city permit service. Fees may be incomplete and include non-development charges; not amounts paid or a parcel total.','no-parcel':'No matching public city parcel record. Unknown, not zero.','ambiguous':'More than one public parcel record. Choose a point inside a single parcel.','no-permit-records':'No matching public permit records. Unknown, not zero.','no-fee-records':'No matching public fee entries. Unknown, not zero.'})[r.status]||'Source result could not be verified. Unknown, not zero.';
      for(const [label,url] of [['Parcel query',r.parcelSource],['Permit query',r.permitSource],['Fee query',r.feeSource]]){
        if(!url)continue;const a=document.createElement('a');a.href=url;a.target='_blank';a.rel='noopener noreferrer';a.textContent=label;$('ventura-sources').append(a,document.createElement('br'));
      }
      if(r.status==='observed-fees'){venturaResult=r;$('ventura-results-panel').hidden=false;venturaRender();}
    }catch{if(seq===venturaRevision&&mapMode==='ventura')$('ventura-status').textContent='City source unavailable, location unsupported, or result exceeds the review limits. No verified fee result; retry with a single parcel.';}
  }
  if($('ventura-panel')){
    $('ventura-point').onclick=()=>venturaLookup({point:[$('ventura-lng').valueAsNumber,$('ventura-lat').valueAsNumber]});
    $('ventura-apn-lookup').onclick=()=>venturaLookup({apn:$('ventura-apn').value});
    for(const id of ['ventura-lng','ventura-lat','ventura-apn'])$(id).addEventListener('input',venturaReset);
    for(const id of ['ventura-filter','ventura-sort'])$(id).addEventListener('input',venturaRender);
  }
  const estimateModes = Object.keys(CHICO||{});
  const parcelModes=['fresno','san-diego'];
  let parcelSeq=0,parcelAbort=null,parcelModule=null,parcelAttempts=0;
  function resetCityParcel(){
    parcelSeq++;parcelAbort?.abort();parcelAbort=null;
    if(!$('city-parcel-panel'))return;
    $('city-apn').value='';$('city-parcel-status').textContent='No parcel selected.';
    $('city-parcel-zone').textContent='';$('city-parcel-sources').replaceChildren();
    if(isCityEstimate(mapMode))paint(null);
  }
  async function lookupCityParcel(input){
    const mode=mapMode;if(!parcelModes.includes(mode))return;
    const seq=++parcelSeq;parcelAbort?.abort();parcelAbort=new AbortController();
    $('city-parcel-status').textContent='Checking public parcel and city GIS...';
    try{
      if(!parcelModule){const retry=parcelAttempts++?'?retry='+parcelAttempts:'';parcelModule=await import((ASSET_PATHS?assetPath('/city-parcel.mjs'):'./city-parcel.mjs')+retry);}
      if(seq!==parcelSeq||mode!==mapMode)return;
      const answer=await parcelModule.cityParcel(mode,input,{signal:parcelAbort.signal});
      if(seq!==parcelSeq||mode!==mapMode)return;
      if(answer.status!=='confirmed'){
        $('city-parcel-status').textContent=({'outside':'Point outside reviewed city query bounds.','ambiguous':'Multiple parcels returned; choose one interior point or full APN.','missing':'No matching public parcel record.','edge':'Point on or near parcel boundary; choose an interior point.','mismatch':'Point and APN geometry could not be reconciled.','city-unconfirmed':'Full parcel city containment could not be confirmed.'})[answer.status]||'Parcel identity unavailable.';
        $('city-parcel-zone').textContent='Parcel context unknown; any displayed estimate is citywide point-only.';
        return;
      }
      $('city-apn').value=answer.apn;
      $('city-parcel-status').textContent='Confirmed mapped APN '+answer.apn+'; full parcel within current city GIS. Parcel and zoning are geographic context, not legal title or permit eligibility. Checked '+answer.checkedAt.slice(0,10)+'.';
      const z=answer.zoning;
      $('city-parcel-zone').textContent=z.kind==='whole'?'Current whole-parcel base zone: '+z.labels.join(', ')+(z.description?' ('+z.description+')':'')+(z.overlay?'; published overlay '+z.overlay:'')+(z.sourceDate?'; source implementation '+z.sourceDate:'')+(z.ordinance?'; ordinance '+z.ordinance:'')+'. Not a zoning clearance.':z.kind==='context'&&z.labels.length?'Intersecting zone context: '+z.labels.join(', ')+'. Whole-parcel zoning not confirmed.':'Whole-parcel zoning unknown.';
      if(mode==='san-diego')$('city-parcel-zone').textContent+=' Fire DIF alternative remains unknown; not included in the three-fee subtotal.';
      for(const [label,url] of Object.entries(answer.sources)){
        const link=document.createElement('a');link.href=url;link.target='_blank';link.rel='noopener noreferrer';link.textContent=({parcel:'Parcel source',city:'City boundary source',zone:'Zoning source',terms:'GIS terms'})[label];$('city-parcel-sources').append(link,document.createTextNode(' · '));
      }
      paint(answer.feature);
      if(input.apn){
        chicoSelection='inside';$('chico-status').textContent='Selected parcel confirmed within current city GIS. Estimate is the reviewed citywide scenario only, not a parcel-specific fee determination.';
        $('chico-lng').value='';$('chico-lat').value='';
      }
      if(map&&mapReady)try{
        marker?.remove();marker=null;
        if(input.apn)map.fitBounds([[answer.bounds[0],answer.bounds[1]],[answer.bounds[2],answer.bounds[3]]],{padding:60,maxZoom:17,duration:0});
      }catch{noMap();}
      chicoRender();
    }catch{
      if(seq!==parcelSeq||mode!==mapMode)return;
      $('city-parcel-status').textContent='Public parcel source unavailable, incomplete or ambiguous; no parcel confirmed.';
      $('city-parcel-zone').textContent='Parcel context unknown; any displayed estimate is citywide point-only.';
    }
  }
  const activeCity = () => CHICO?.[mapMode];
  const isCityEstimate = mode => estimateModes.includes(mode);
  let chicoSelection = null;
  function initCityPanel() {
    const entry=activeCity(); if (!entry || !$('chico-panel')) return;
    const s=entry.scenario, name=s.geometry.name, point=s.geometry.inside_lnglat;
    $('city-pill').textContent=name.toUpperCase()+' - CITYWIDE ESTIMATE';
    $('city-parcel-panel').hidden=!parcelModes.includes(mapMode);
    $('city-heading').textContent='Estimate selected '+name+' fees';
    $('chico-lat').value=point[1]; $('chico-lng').value=point[0];
    $('chico-date').min=s.start_date; $('chico-date').max=s.review_window_end;
    const banded=Array.isArray(s.bands);
    $('city-unit-count').hidden=banded;
    $('city-unit-size').hidden=!banded;
    $('chico-units').value=1;
    $('city-sf').value='';
    const today=oaklandDate(new Date());
    $('chico-date').value=today>=s.start_date&&today<=s.review_window_end?today:s.review_window_end;
    $('city-date-note').textContent='Reviewed date window: '+s.start_date+' to '+s.review_window_end+'. '+(s.end_note||'No extrapolation.')+(today>s.review_window_end?' Defaulting to last reviewed date; not a current quote.':'');
    $('city-scope').textContent=s.eligibility;
    $('city-density-panel').hidden=!s.required_density;
    $('city-density-affirm').checked=false;
    $('city-sort').value='';
    $('city-fee-label').textContent=(banded?s.bands[0].components.length:s.components.length)+' selected municipal fees - partial estimate';
    $('city-exclusions').textContent=s.not_included;
    $('city-schedule-link').textContent='Explore '+name+' schedules on MFA';
    $('city-schedule-link').href='https://mfa.amyc.us/?view=schedules&scagencies='+encodeURIComponent(s.agency);
    chicoReset();
  }
  function chicoReset() {
    chicoSelection = null;
    if (!$('chico-panel')) return;
    resetCityParcel();
    if(isCityEstimate(mapMode)){ try { marker?.remove(); } catch{noMap();} marker=null; }
    $('chico-status').textContent = 'Choose a point inside the selected city.';
    $('chico-affirm').checked = false;
    $('city-density-affirm').checked=false;
    chicoRender();
  }
  function chicoRender() {
    if (!$('chico-panel')) return;
    const rows = $('chico-fees'); rows.replaceChildren();
    const answer = activeCity() && chicoEstimate(activeCity().scenario,{point:chicoSelection,units:$('chico-units').valueAsNumber,unitSF:$('city-sf').valueAsNumber,date:$('chico-date').value,affirmed:$('chico-affirm').checked,densityAffirmed:$('city-density-affirm').checked});
    $('chico-result').textContent = answer ? money(answer.total) : 'No estimate';
    $('city-band-note').textContent=answer?.band?'Exact reviewed dwelling size band: '+answer.band.min.toLocaleString('en-US')+'–'+answer.band.max.toLocaleString('en-US')+' sq ft.':'';
    $('city-band-note').hidden=!answer?.band;
    $('city-fire-panel').hidden=!answer?.fireOptions;
    const conditional=$('city-fire-options');conditional.replaceChildren();
    if(answer?.fireOptions){
      const fixture=activeCity().scenario.fire_options;
      $('city-fire-source').href=fixture.source.url+'#page='+fixture.source.physical_pdf_page;
      $('city-fire-worksheet').href=fixture.official_apn_verification_link;
      for(const a of answer.fireOptions.alternatives){
        const row=conditional.insertRow();
        const label=row.insertCell();label.textContent=a.name;
        const condition=document.createElement('small');condition.className='hint';condition.textContent=a.applicability;label.append(document.createElement('br'),condition);
        row.insertCell().textContent=money(a.current_rate_cents_per_dwelling_unit);
        row.insertCell().textContent=money(a.conditional_selected_four_subtotal_cents);
      }
    }
    if (!answer) return;
    const sort=$('city-sort').value;
    const components=sort?[...answer.components].sort((a,b)=>sort==='high'?b.cents-a.cents:a.cents-b.cents):answer.components;
    for (const fee of components) {
      const row = rows.insertRow(), label = row.insertCell(), price = row.insertCell(), link = document.createElement('a');
      link.href = fee.official_source_url + '#page=' + fee.physical_pdf_page;
      link.target='_blank'; link.rel='noopener noreferrer';
      link.textContent=fee.name + ' (p. ' + (fee.printed_page || fee.physical_pdf_page) + ')'; label.append(link);
      if(fee.authority){ const authority=document.createElement('a');authority.href=fee.authority.official_source_url+'#page='+fee.authority.physical_pdf_page;authority.target='_blank';authority.rel='noopener noreferrer';authority.textContent=' Fee rules';label.append(authority); }
      if(fee.authority_url){const a=document.createElement('a');a.href=fee.authority_url;a.target='_blank';a.rel='noopener noreferrer';a.textContent=fee.authority_label;label.append(document.createElement('br'),a);}
      if(fee.authority_finance_url){const a=document.createElement('a');a.href=fee.authority_finance_url;a.target='_blank';a.rel='noopener noreferrer';a.textContent='Finance schedule listing';label.append(document.createElement('br'),a);}
      price.textContent=money(fee.cents);
      const details=document.createElement('small');details.className='hint';details.textContent=money(fee.cents_per_dwelling_unit)+' per dwelling unit; '+fee.printed_row;label.append(document.createElement('br'),details);
    }
  }
  function chicoLookup(lng,lat) {
    const city=activeCity(); if (!city) return;
    chicoReset();
    $('chico-lat').value=Number.isFinite(lat)?lat.toFixed(8):'';
    $('chico-lng').value=Number.isFinite(lng)?lng.toFixed(8):'';
    chicoSelection=chicoPoint(city.boundary,lng,lat,city.scenario.geoid);
    $('chico-status').textContent=({inside:'Selected point lies inside the approximate 2026 '+city.scenario.geometry.name+' city boundary; parcel identity and eligibility are unverified.',edge:'Within the 50 m uncertainty buffer: no estimate.',outside:'Outside the checked city boundary: no estimate.',unavailable:'City boundary unavailable: no estimate.'})[chicoSelection];
    if (map && Number.isFinite(lng)&&Number.isFinite(lat)) try {
      marker?.remove(); marker=new maplibregl.Marker({color:'#155f59'}).setLngLat([lng,lat]).addTo(map);
    } catch { noMap(); }
    chicoRender();
    if(parcelModes.includes(mapMode)&&Number.isFinite(lng)&&Number.isFinite(lat))void lookupCityParcel({point:[lng,lat]});
  }
  if ($('chico-panel')) {
    $('chico-date').value=oaklandDate(new Date());
    $('chico-locate').onclick=()=>chicoLookup($('chico-lng').valueAsNumber,$('chico-lat').valueAsNumber);
    $('city-apn').addEventListener('input',()=>{const raw=$('city-apn').value;chicoReset();$('city-apn').value=raw;});
    $('city-apn-lookup').onclick=()=>{const raw=$('city-apn').value;chicoReset();$('city-apn').value=raw;void lookupCityParcel({apn:raw});};
    for(const id of ['chico-units','city-sf','chico-date','chico-affirm','city-density-affirm','city-sort']) $(id).addEventListener('input',chicoRender);
    for(const id of ['chico-lng','chico-lat']) $(id).addEventListener('input',chicoReset);
  }
  async function loadZones() {
    const r = await fetch(ZONE_URL,{mode:'same-origin',credentials:'omit',redirect:'error',
      referrerPolicy:'no-referrer', signal:AbortSignal.timeout(12000)});
    check(r.ok);
    const raw = await r.arrayBuffer();
    const sum = await crypto.subtle.digest('SHA-256', raw);
    const hex = Array.from(new Uint8Array(sum),b => b.toString(16).padStart(2,'0')).join('');
    check(hex === ZONE_SHA256);
    return zoneIndex(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw)));
  }
  function getZones() {
    if (!zoneData) zoneData = loadZones().catch(e => {
      zoneData = null;
      throw e;
    });
    return zoneData;
  }
  async function cityParcel(point, controller) {
    const p = new URLSearchParams({f:'geojson',where:'1=1',geometryType:'esriGeometryPoint',
      geometry:JSON.stringify({x:point[0],y:point[1],spatialReference:{wkid:4326}}),
      inSR:'4326',outSR:'4326',spatialRel:'esriSpatialRelIntersects',
      outFields:'PRINTPARCEL,APN_GROUND',returnGeometry:'true',resultRecordCount:String(LIMIT)});
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const r = await fetch(PARCEL_URL + '?' + p,{signal:controller.signal,credentials:'omit',
        referrerPolicy:'no-referrer',cache:'no-store',redirect:'error'});
      if (r.ok) return await r.json();
    } catch { /* The independently verified point still has a geographic result. */ }
    finally { clearTimeout(timer); }
    return null;
  }
  const pointMessages = {
    edge: 'This point is within about 50 ft of a mapped fee-zone boundary. The map cannot assign a single zone here.',
    overlap: 'The city’s fee zones overlap at this point. The applicable zone needs review.',
    outside: 'This point is outside the mapped Oakland fee zones or inside an unmapped area.'
  };
  const parcelMessages = {
    unavailable: 'The city parcel service is unavailable.',
    missing: 'The city returned no parcel at this point.',
    multiple: 'Several parcels meet or overlap here. Try a point inside a single parcel.',
    incomplete: 'The city returned an incomplete parcel list. Try a point inside a single parcel.',
    invalid: 'The city parcel geometry could not be verified.',
    mismatch: 'The returned parcel does not contain the selected location.',
    parcelEdge: 'This point is on or very close to a parcel boundary. Try a point farther inside.',
    split: 'The parcel crosses or approaches a fee-zone boundary, or its parts do not all share a zone.'
  };
  function reset() {
    revision++;
    active?.abort();
    active = null;
    try { marker?.remove(); } catch { noMap(); }
    marker = null;
    paint(null);
    $('choices').replaceChildren();
    $('place').textContent = 'No parcel selected';
    $('coord').textContent = '';
    $('state').textContent = 'Select an Oakland location.';
    show('Locate a project', 'idle', 'Locate a project');
  }
  async function lookup(lng,lat) {
    if (mapMode !== 'oakland') return;
    reset();
    const seq = revision;
    if (!Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lng) > 180 || Math.abs(lat) > 90) {
      $('state').textContent = 'Enter valid latitude and longitude.';
      return;
    }
    const point = [lng,lat];
    $('lng').value = lng.toFixed(8);
    $('lat').value = lat.toFixed(8);
    $('coord').textContent = lat.toFixed(6) + ', ' + lng.toFixed(6);
    $('place').textContent = 'Selected point';
    if (!inBounds(lng,lat)) {
      $('state').textContent = 'Outside the Oakland preview area.';
      show('Outside coverage','review','Outside coverage');
      return;
    }
    if (map) {
      try {
        marker = new maplibregl.Marker({color:'#155f59'}).setLngLat(point).addTo(map);
        if (!map.getBounds().contains(point)) map.easeTo({center:point,zoom:15});
      } catch { noMap(); }
    }
    $('state').textContent = 'Checking Oakland’s fee-zone boundaries…';
    show('Checking location…','lookup','Checking location…');
    let index;
    try { index = await getZones(); }
    catch {
      if (seq !== revision) return;
      $('state').textContent = 'The city fee-zone layer could not be verified. Please try again.';
      show('Zone unavailable','review','Zone unavailable');
      return;
    }
    if (seq !== revision) return;
    const match = pointZone(index, point);
    if (!match.zone) {
      $('state').textContent = pointMessages[match.kind];
      const label = match.kind === 'outside' ? 'Outside mapped zones' : 'Zone boundary review';
      show(label, 'review', 'No estimate');
      return;
    }
    const zone = match.zone;
    const label = 'Zone ' + zone;
    $('state').textContent = 'Checking the whole parcel against the city’s fee zones…';
    show(label + ' · point', 'lookup', 'Checking parcel…');
    active = new AbortController();
    const data = await cityParcel(point, active);
    if (seq !== revision) return;
    active = null;
    const {kind, feature} = parcelZone(index, point, zone, data);
    if (feature) {
      const id = feature.properties.PRINTPARCEL || feature.properties.APN_GROUND;
      $('place').textContent = id ? 'Parcel ' + String(id) : 'City parcel';
      paint(feature);
    }
    if (kind === 'parcel') {
      $('state').textContent = 'The entire mapped parcel lies in ' + label + '. Boundaries are approximate.';
      show(label + ' · whole parcel','ready','',zone);
    } else if (kind === 'unavailable' || kind === 'missing') {
      $('state').textContent = parcelMessages[kind] + ' ' + label + ' applies to this map point only.';
      show(label + ' · point only','ready','',zone,true);
    } else {
      $('state').textContent = parcelMessages[kind] + ' The point alone cannot establish a parcel estimate.';
      show(label + ' · point only','review','Parcel review needed');
    }
  }

  for (const id of ['use','units','area','date','scope','smallest','removedUnits','removedArea']) $(id).addEventListener('input',render);
  for (const id of ['lat','lng']) {
    $(id).addEventListener('input',() => { if (mapMode === 'oakland') reset(); });
    $(id).addEventListener('keydown',e => { if (e.key === 'Enter') $('locate').click(); });
  }
  $('date').value = oaklandDate(new Date());
  $('locate').onclick = () => lookup($('lng').valueAsNumber,$('lat').valueAsNumber);
  $('clear').onclick = () => { if (mapMode === 'oakland') reset(); };
  $('map-mode').addEventListener('change',e => changeMapMode(e.currentTarget.value));
  // Filtering retains the current map selection and never triggers requests.
  // Rebuild options rather than rely on hidden/disabled native mobile options.
  const modeSearch = $('map-search'), modeMenu = $('map-mode'), modeCount = $('map-search-count');
  if (modeSearch && modeMenu.options) {
    const original = Array.from(modeMenu.options, option => ({
      value: option.value, label: option.textContent, group: option.parentElement.tagName === "OPTGROUP" ? option.parentElement.label : ""
    }));
    const words = text => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[a-z0-9]+/g) || [];
    function filterModes() {
      const active = modeMenu.value;
      const terms = words(modeSearch.value);
      const matches = original.filter(option => terms.every(term => words(option.label + ' ' + option.value).some(word => word.includes(term))));
      const visible = original.filter(option => option.value === active || matches.includes(option));
      const nodes = [], groups = new Map();
      for (const option of visible) {
        const node = document.createElement('option');
        node.value = option.value;
        node.textContent = option.label + (matches.includes(option) ? '' : ' (current view)');
        if (option.group) {
          if (!groups.has(option.group)) {
            const group = document.createElement('optgroup');
            group.label = option.group;
            groups.set(option.group, group); nodes.push(group);
          }
          groups.get(option.group).append(node);
        } else nodes.push(node);
      }
      modeMenu.replaceChildren(...nodes);
      modeMenu.value = active;
      modeCount.textContent = matches.length + ' matching views' + (matches.some(option => option.value === active) ? '' : ' - current view retained');
    }
    modeSearch.addEventListener('input', filterModes);
    modeMenu.addEventListener('change', filterModes);
    filterModes();
  }

  $('district-retry').onclick = () => { if (mapMode === 'district') { $('district-status').focus?.({preventScroll:true});void loadDistrictPanel(); } };
  $('history-retry').onclick = () => { if (mapMode === 'fallbrook') { $('history-status').focus?.({preventScroll:true});void loadHistoryPanel(); } };
  $('water-retry').onclick = () => { if (isWaterMode(mapMode)) { $('water-status').focus?.({preventScroll:true});void loadWaterPanel(mapMode); } };
  reset();
  startMap();
  // Browsers may restore form state after a reload/back navigation. Align the
  // selected mode and panels rather than leaving a district choice above Oakland.
  changeMapMode($('map-mode').value);
})();

// Adapt only OpenFreeMap Positron vector paint. The parcel overlay, marker,
// shields, sprites, controls and attribution retain their original colors.
function bindMapTheme(map) {
  if (!map.getStyle || !map.setPaintProperty) return;
  const paints = [];
  function remember(layer, key, dark) {
    paints.push({id: layer.id, key, light: layer.paint[key] ?? null, dark});
  }
  const areas = {
    park: '#1c3936', landcover: '#23413d', water: '#0c2132',
    landuse: '#242a35', building: '#313a48', aeroway: '#404a57', transportation: '#36424e'
  };
  const lines = {
    waterway: '#173951', boundary: '#79889a', aeroway: '#515e69', transportation: '#515e69'
  };
  for (const layer of map.getStyle().layers) {
    const source = layer['source-layer'];
    if (!layer.paint) continue;
    if (layer.type === 'background' && layer.id === 'background') {
      remember(layer, 'background-color', '#202632');
    }
    if (layer.source !== 'openmaptiles') continue;
    if (layer.type === 'fill' && Object.hasOwn(areas, source)) {
      remember(layer, 'fill-color', areas[source]);
      if (layer.paint['fill-outline-color']) remember(layer, 'fill-outline-color', '#414d5c');
    }
    if (layer.type === 'line' && Object.hasOwn(lines, source)) {
      const border = layer.id.endsWith('_casing') || layer.id.endsWith('_dashline');
      const major = layer.id.endsWith('_inner');
      remember(layer, 'line-color', border ? '#2c3542' : major ? '#657481' : lines[source]);
    }
    if (layer.type === 'symbol' && layer.paint['text-color']) {
      remember(layer, 'text-color', source?.startsWith('water') ? '#b4defc' : '#f2f5fa');
      remember(layer, 'text-halo-color', '#141b24');
    }
  }
  const root = document.documentElement;
  let dark = false;
  function refresh() {
    const active = getComputedStyle(root).colorScheme === 'dark';
    if (active === dark) return;
    dark = active;
    for (const entry of paints) {
      map.setPaintProperty(entry.id, entry.key, dark ? entry.dark : entry.light);
    }
  }
  const observer = new MutationObserver(refresh);
  observer.observe(root, {attributes: true, attributeFilter: ['data-theme', 'data-theme-tone', 'style']});
  map.once('remove', () => observer.disconnect());
  refresh();
}
