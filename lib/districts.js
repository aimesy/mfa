// California Assembly and Senate districts for each agency, from
// legislative/districts.json (built by scripts/legislative.py). Pure, with no
// DOM, so tests/districts.test.mjs covers it in node.
//
// An agency is listed under every district its territory reaches, even by a
// small part, so lists overlap and district totals double count. share is the
// fraction of the agency's 2020 residents in the district (null when it has
// none); a district under 1% of residents is an edge contact. Lookups are by
// exact name: the build resolves every spelling the viewer meets.

export const DISTRICTS_URL = "legislative/districts.json";

const COLUMNS = ["name", "type", "county", "class", "basis", "note", "ad", "sd", "release", "roster"];
const BASES = ["boundary", "district_boundary", "same_as", "approximate", "unmapped"];
const SEATS = { ad: 80, sd: 40 };
const LABEL = { ad: "Assembly District", sd: "Senate District" };
const EDGE = 0.01;

// A county-free spelling can identify more than one district. Only the
// reviewed document can supply the missing county. Source IDs alone can
// survive a change of document, so match the content hash as well.
const reviewedDocuments = new Map([
  ["source-79cfe9f10f18a81d", { name: "Liberty Elementary", county: "Sonoma",
    sha: "79cfe9f10f18a81de282e5fc6335c24f8d9b29cf163531a114956f85adfdc9fb" }],
  ["source-e241851f801c91b3", { name: "Washington Unified", county: "Fresno",
    sha: "e241851f801c91b39ce05e3df4aea9b1ac0d70e91367cc7d34efe5b16e69307e" }],
  ["central-usd-551832550a0c", { name: "Central Unified School District", county: "Fresno",
    sha: "551832550a0cd403288e3dcfeffad25e7c26f2ed0741921075590ca49ba5c615" }],
  ["s3-ee4d0e6a4bbaa6e9", { name: "Jefferson School District", county: "San Joaquin",
    sha: "ee4d0e6a4bbaa6e9907e1d6927137fb8c71aa708a80e543e4c3ee5bf1db56f8f" }],
  ["s7-239acfb10882b116", { name: "Montezuma Fire Protection District", county: "San Joaquin",
    sha: "239acfb10882b11690b260a3a5bd2c0c278402b71e34ba94d3365cb86e1d3ffc" }],
  ["s7-c23387576ad5c8f0", { name: "Montezuma Fire Protection District", county: "San Joaquin",
    sha: "c23387576ad5c8f0c291702f082c2a2e515f7c3a87646c94fb7eda3612d76cfb" }],
  ["pioneer-union-esd-16c636e8b3e5", { name: "Pioneer Union Elementary School District", county: "Kings",
    sha: "16c636e8b3e58934f6641b1072451991ca2084277540eeef6927952f6082a28b" }],
  ["annual-c4eae8efbbc70e4c8c", { name: "Washington Unified", county: "Fresno",
    sha: "c4eae8efbbc70e4c8c61674e203e551fa1a49e94235d8490198264d4b5fcdd8a" }],
  ["washington-usd-63945f410f35", { name: "Washington Unified School District", county: "Fresno",
    sha: "63945f410f359527bcbe08b1e9069c87fc2ab341bf420be9d716e4edaa5796a4" }],
  ["source-db47142e5c818d87", { name: "Westside Union School District", county: "Los Angeles",
    sha: "db47142e5c818d873726ccc50910842572e13e3e667cb143fc9986dfeec43129" }],
]);
const needsCounty = new Set([...reviewedDocuments.values()].map((x) => x.name));
needsCounty.add("North County Fire Protection District");

export function documentDistrictAgency(doc, entity) {
  const name = doc.receiving_entity || doc.agency;
  const match = entity?.name === name ? entity : null;
  const type = doc.entity_type || match?.type;
  const verified = reviewedDocuments.get(doc.source_id);
  let county = doc.county || "";
  if (!county && needsCounty.has(name)) {
    if (verified && verified.name === name && doc.source_sha256 === verified.sha) county = verified.county;
  } else if (!county && match) {
    county = match.county;
  }
  return [name, { type, county }];
}

export function releaseDistrictAgency(model, name) {
  const e = model?.entityByName.get(name);
  if (!e) return [name];
  if (!e.county && needsCounty.has(name) && e.sources?.size === 1) {
    const doc = model.sourceById.get(e.sources.values().next().value);
    if (doc?.receiving_entity === name) return documentDistrictAgency(doc, e);
  }
  return [name, { type: e.type, county: e.county }];
}

function fail(msg) {
  throw new Error(`districts.json: ${msg}`);
}

function splitCounties(c) {
  return String(c || "").split(/[;,]/).map((s) => s.trim()).filter(Boolean);
}

// [n, share permille or null, area permille, ...] to district entries.
function districtList(flat, where) {
  if (!Array.isArray(flat) || flat.length % 3) fail(`${where} is not a flat list of triples`);
  const out = [];
  for (let i = 0; i < flat.length; i += 3) {
    const [n, s, a] = flat.slice(i, i + 3);
    if (!Number.isInteger(n) || (s !== null && !Number.isInteger(s)) || !Number.isInteger(a)) fail(`${where} has a bad entry`);
    const share = s === null ? null : s / 1000;
    out.push(Object.freeze({ n, share, area_share: a / 1000, edge: share === null || share < EDGE }));
  }
  return Object.freeze(out);
}

export function indexDistricts(json) {
  if (!json || typeof json !== "object") fail("not an object");
  const { meta, counties, types, classes, bases, notes, chambers, columns, agencies, aliases } = json;
  if (!meta || typeof meta.caveat !== "string" || typeof meta.plan !== "string") fail("meta is missing");
  if (!Array.isArray(counties) || !Array.isArray(types) || !Array.isArray(classes) || !Array.isArray(notes)) fail("lookup tables are missing");
  if (JSON.stringify(columns) !== JSON.stringify(COLUMNS)) fail("unexpected columns");
  if (JSON.stringify(bases) !== JSON.stringify(BASES)) fail("unexpected bases");
  if (!Array.isArray(agencies) || !aliases || typeof aliases !== "object") fail("agencies are missing");

  const outChambers = {};
  for (const ch of Object.keys(SEATS)) {
    const rows = chambers?.[ch];
    if (!Array.isArray(rows) || rows.length !== SEATS[ch]) fail(`${ch} must list ${SEATS[ch]} districts`);
    outChambers[ch] = Object.freeze(rows.map(([n, cs], i) => {
      if (n !== i + 1) fail(`${ch} districts are out of order`);
      return Object.freeze({ n, label: `${LABEL[ch]} ${n}`, counties: Object.freeze(cs.map((c) => counties[c])) });
    }));
  }
  Object.freeze(outChambers);

  const records = agencies.map((row, i) => {
    if (!Array.isArray(row) || row.length !== COLUMNS.length) fail(`agency ${i} has the wrong width`);
    const [name, t, c, cl, b, note, ad, sd] = row;
    const rec = {
      key: `${name}|${types[t]}|${counties[c]}`,
      name,
      type: types[t],
      county: counties[c],
      class: classes[cl],
      basis: BASES[b],
      basis_note: note >= 0 ? notes[note] : "",
      ad: districtList(ad, `${name} ad`),
      sd: districtList(sd, `${name} sd`),
    };
    if (typeof name !== "string" || rec.type === undefined || rec.county === undefined || !rec.class || !rec.basis) {
      fail(`agency ${i} has a bad lookup index`);
    }
    return Object.freeze(rec);
  });

  // Every name a record answers to: its own, the release's, and the aliases.
  const byName = new Map();
  const add = (n, i) => {
    const l = byName.get(n);
    if (!l) byName.set(n, [i]);
    else if (!l.includes(i)) l.push(i);
  };
  agencies.forEach((row, i) => {
    add(row[0], i);
    for (const n of row[8]) add(n, i);
  });
  for (const [n, v] of Object.entries(aliases)) {
    for (const i of Array.isArray(v) ? v : [v]) {
      if (!records[i]) fail(`alias ${n} points nowhere`);
      add(n, i);
    }
  }

  // Both counties have a roster record. Keeping only the one cited in
  // fee collections would make a bare name look unique.
  records.forEach((r, i) => {
    if (r.class !== "special" || !r.county) return;
    const suffix = ` (${r.county})`;
    if (!r.name.endsWith(suffix)) return;
    const bare = r.name.slice(0, -suffix.length);
    if (needsCounty.has(bare)) add(bare, i);
  });

  // Several records can share a name (roster rows in two counties); type
  // then county settle it, and a tie stays unresolved. A county the caller
  // names must overlap the record's even when one record has the name, so an
  // agency the build did not map never takes a namesake's districts.
  function lookup(name, { type, county } = {}) {
    let c = (byName.get(name) || []).map((i) => records[i]);
    if (c.length > 1 && type) {
      const t = c.filter((r) => r.type === type);
      if (t.length) c = t;
    }
    const want = splitCounties(county);
    if (!want.length && needsCounty.has(name)) return null;
    const inCounty = (r) => {
      const has = splitCounties(r.county);
      return !want.length || !has.length || has.some((x) => want.includes(x));
    };
    if (c.length > 1 && want.length) {
      const k = c.filter(inCounty);
      if (k.length) c = k;
    }
    return c.length === 1 && inCounty(c[0]) ? c[0] : null;
  }

  function districtKeys(name, opts) {
    const r = lookup(name, opts);
    if (!r || r.basis === "unmapped") return null;
    return { ad: r.ad.map((d) => String(d.n)), sd: r.sd.map((d) => String(d.n)) };
  }

  const mapped = Object.freeze(records.filter((r) => r.basis !== "unmapped"));
  return Object.freeze({ meta: Object.freeze({ ...meta }), chambers: outChambers, lookup, districtKeys, agencies: () => mapped });
}

let memo = null;

// fetchJson(url) is the caller's loader. A failed load is forgotten so the
// next call tries again.
export function loadDistricts(fetchJson) {
  if (memo) return memo;
  const p = Promise.resolve().then(() => fetchJson(DISTRICTS_URL)).then(indexDistricts);
  memo = p;
  p.catch(() => {
    if (memo === p) memo = null;
  });
  return p;
}

// Qualified tokens keep Assembly 15 and Senate 15 distinct. Legacy numeric
// ad/sd links retain their original intersection semantics.
export const LEGISLATIVE_GROUPS = [
  { key: "ad", label: "Assembly districts", prefix: "Assembly", seats: 80 },
  { key: "sd", label: "Senate districts", prefix: "Senate", seats: 40 },
];
const DISTRICT_NONE = "__none";
export function legislativeChoice(value) {
  return [...new Set(String(value || "").split("|").filter(token => LEGISLATIVE_GROUPS.some(({key,seats}) => {
    if (token === key) return true;
    const match = new RegExp("^"+key+"/([1-9][0-9]?)$").exec(token);
    return match && +match[1] <= seats;
  }) || token === DISTRICT_NONE))].join("|");
}
export function legislativeLabel(token) {
  if (token === DISTRICT_NONE) return "Not mapped";
  const [key,n] = token.split("/");
  const chamber = LEGISLATIVE_GROUPS.find(g => g.key === key);
  return chamber ? n ? chamber.prefix+" "+n : chamber.label : token;
}
export function matchesLegislative(raw, keys) {
  return raw.split("|").some(token => {
    if (token === DISTRICT_NONE) return !keys?.ad?.length && !keys?.sd?.length;
    const [which,n] = token.split("/");
    return n ? keys?.[which]?.some(v => String(v) === n) : !!keys?.[which]?.length;
  });
}
export function legislativeTree(rows, keysFor) {
  const keys = rows.map(keysFor);
  const groups = LEGISLATIVE_GROUPS.map(({key,label,seats}) => {
    const counts = new Map();
    let count=0;
    for (const agency of keys) {
      const districts = new Set(agency?.[key]?.map(String) || []);
      if (districts.size) count++;
      for (const n of districts) counts.set(n,(counts.get(n)||0)+1);
    }
    return { value:key, label, count, children:Array.from({length:seats},(_,i)=>i+1).map(n=>({
      value:key+"/"+n, label:legislativeLabel(key+"/"+n), count:counts.get(String(n))||0,
    })) };
  });
  groups.push({value:DISTRICT_NONE,label:"Not mapped",count:keys.filter(k=>!k?.ad?.length&&!k?.sd?.length).length,children:[]});
  return groups;
}
