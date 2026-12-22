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
  // San Diego County's FY 2021–22 fire mitigation filing, pages 1, 2 and 16.
  ["s3-f2a5d1a3d131c79b", { name: "North County Fire Protection District", county: "San Diego",
    sha: "f2a5d1a3d131c79b19a9eabd44c7c6535bf07bf666977e4240efde4b71a6dce8" }],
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

// Only the source page needs these missing filters. The receipt or rate
// belongs to one published recipient, even when another agency compiled
// the report. Match the names as printed, including historical spellings.
// The Bakersfield NOR trust reports use Kern, the district's mapped county.
// A schedule county describes the filing, not a limit on a district's territory.
const publicationRoles = new Map([
  ["imperial-county-a5a66ede902a~Gateway of the Americas County Service Area",
    { county: "Imperial", type: "county_service_area", sha: "a5a66ede902a356f23157421d2df43c845b4eb5b4779daa5d53ed318ac8d18db" }],
  ["lakeport-dc1d5f6eb955~City of Lakeport Municipal Sewer District",
    { county: "Lake", type: "special_district", sha: "dc1d5f6eb955876b5a1d15207ce7890765abe02ace58f21c1149f4a9be01081d" }],
  ["tulare-county-5340d260e313~County Service Area No. 1 (Tulare)",
    { county: "Tulare", type: "special_district", sha: "5340d260e31341c00d4899e27c51448ea6a5dece2eeb555bceaa370687ea8679" }],
  ["alpine-county-d67bf20d73a7~Kirkwood Meadows Public Utilities District",
    { county: "Alpine", type: "special_district", sha: "d67bf20d73a74e3e8bef13d44207ad3a1d4d5870f55190cd4f4c0d6795f08a66" }],
  ["annual-7e345b20e9099fc480~San Joaquin Council of Governments",
    { county: "San Joaquin", type: "joint_powers_authority", sha: "7e345b20e9099fc48030bc3525a9325a0710ecf5a5ee1e626f0e03f879916780" }],
  ["annual-e81d024b106c996edb~San Joaquin Council of Governments",
    { county: "San Joaquin", type: "joint_powers_authority", sha: "e81d024b106c996edbc98dc86244c360fb992b531720762345566eef34e75e8a" }],
  ["calimesa-116463060452~Yucaipa Valley Water District",
    { county: "Riverside", type: "special_district", sha: "1164630604522f61bc5e533fbc554a5fe75583bdb0b339c67ea1eca1a81d501b" }],
  ["combined-filing-3476ee5f6f57~CAMERON PARK COMMUNITY SERVICE DISTRICT",
    { county: "El Dorado", type: "special_district", sha: "3476ee5f6f570e26316a2954004648e09a40f46996c364ef8b6a4d7dc9041be9" }],
  ["combined-filing-3476ee5f6f57~DIAMOND SPRINGS – EL DORADO FIRE PROTECTION DISTRICT",
    { county: "El Dorado", type: "special_district", sha: "3476ee5f6f570e26316a2954004648e09a40f46996c364ef8b6a4d7dc9041be9" }],
  ["combined-filing-3476ee5f6f57~EL DORADO HILLS COMMUNITY SERVICE DISTRICT",
    { county: "El Dorado", type: "special_district", sha: "3476ee5f6f570e26316a2954004648e09a40f46996c364ef8b6a4d7dc9041be9" }],
  ["fremont-81e8959e73fb~Union Sanitary District (Alameda)",
    { county: "Alameda", type: "special_district", sha: "81e8959e73fb7236536e45ae9fc67d3bff9d77932815e95b88ce4a17f1a64f90" }],
  ["hesperia-c440b65fb3c4~Victor Valley Wastewater Reclamation Authority",
    { county: "San Bernardino", type: "joint_powers_authority", sha: "c440b65fb3c4f992db80637ee958dbc433b5ce788ac12288ee137e8013957133" }],
  ["laguna-woods-d31f63d623f6~Capistrano Unified",
    { county: "Orange", type: "school_district", sha: "d31f63d623f6dbb63c7351ab551b9ac3ee7d906669a14cd4f36f6a070d43adc6" }],
  ["laguna-woods-d31f63d623f6~Laguna Beach Unified",
    { county: "Orange", type: "school_district", sha: "d31f63d623f6dbb63c7351ab551b9ac3ee7d906669a14cd4f36f6a070d43adc6" }],
  ["placerville-93f9826fcd3f~El Dorado Irrigation District",
    { county: "El Dorado", type: "special_district", sha: "93f9826fcd3f6ac5dc47d3dea5a667d8f2b0cda0961710b2be0f03626a1038df" }],
  ["s1-0a7ea8179c363c48~Diamond Springs-El Dorado Fire Protection District",
    { county: "El Dorado", type: "special_district", sha: "0a7ea8179c363c48d4699530cd320badc41c553d11236ead4e9665cfb13721a4" }],
  ["s1-0a7ea8179c363c48~El Dorado Hills County Water District (El Dorado Hills Fire)",
    { county: "El Dorado", type: "special_district", sha: "0a7ea8179c363c48d4699530cd320badc41c553d11236ead4e9665cfb13721a4" }],
  ["s3-f2a5d1a3d131c79b~North County Fire Protection District",
    { county: "San Diego", type: "special_district", sha: "f2a5d1a3d131c79b19a9eabd44c7c6535bf07bf666977e4240efde4b71a6dce8" }],
  ["sandag-9e2a0db5398e~San Diego Association of Governments",
    { county: "San Diego", type: "joint_powers_authority", sha: "9e2a0db5398e6ff0b17639647180914bd53a932a4952055b909a34674bb64fa7" }],
  ["source-41c3e1fd0ffbab49~North of the River Recreation and Park District",
    { county: "Kern", type: "special_district", sha: "41c3e1fd0ffbab4901b62fb790a073cfcf614d4fff164cdb4bbb68578c7294fd" }],
  ["source-c13964b438539fa0~North of the River Recreation and Park District",
    { county: "Kern", type: "special_district", sha: "c13964b438539fa0d10082c0380086ee5d93cab2c00c0dc19392cff72ba1f4c5" }],
  ["source-ebe4724462571fbf~San Luis Obispo County / County Service Area 7-A",
    { county: "San Luis Obispo", type: "special_district", sha: "ebe4724462571fbf4b8a62a2b9d6d277e66109a42dd6afa705935b1f99d6edfb" }],
  ["source-f75d9f6b640efd13~North of the River Recreation and Parks",
    { county: "Kern", type: "special_district", sha: "f75d9f6b640efd13d8b1abdee118527332cb24969c5c79f85f8f0ff9e94d0627" }],
  ["source-f86777c9e9cec9f9~North of the River Recreation and Park District",
    { county: "Kern", type: "special_district", sha: "f86777c9e9cec9f9a870a387c4e96a1015e0f5c4396cd2cf977b743fa24b8495" }],
  ["st-helena-b96e14ba6033~Saint Helena Unified",
    { county: "Napa", type: "school_district", sha: "b96e14ba60332761542a994f2b7e53075cdac297b4cd1834a1ce2e74ad0b4b9e" }],
]);

export function documentDistrictAgency(doc, entity) {
  const name = doc.receiving_entity || doc.agency;
  const match = entity?.name === name ? entity : null;
  const ref = !doc._whole && publicationRoles.get(doc.source_id + "~" + name);
  const role = ref && ref.sha === doc.source_sha256 ? ref : null;
  const type = doc.entity_type || role?.type || match?.type;
  const verified = reviewedDocuments.get(doc.source_id);
  let county = doc.county || role?.county || "";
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
