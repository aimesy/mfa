// Reviewed jurisdiction display only. No fee estimates, schedules, parcel data,
// assessment joins, or conclusions about water/sewer service.
export const SOURCE = Object.freeze({
  release: 'sd-lafco-fund667000-retrieved-20261224',
  agencyName: 'Rainbow Municipal Water District',
  agencyClass: 'special_district',
  sourceKind: 'property_tax_fund_district_boundary',
  layers: Object.freeze([272, 364]),
  fund: 667000,
  objectId: 40,
  sourceURI: 'https://gis-public.sandiegocounty.gov/arcgis/rest/services/LAFCO/lafco_special_dist/MapServer/364',
  sourceOwner: 'San Diego County Assessor',
  geoCRS: 'EPSG:4326',
  nativeCRS: 'EPSG:2230',
  areaCRS: 'EPSG:3310',
  retrievedUTC: '2026-12-24T23:36:46.895419+00:00',
  effectiveDate: null,
  sha256: '021e687fa5cadcf37a4efc8ed8ebc3086464b5810b3fa4ea8b06c3557d6077fb',
  bounds: Object.freeze([
    Object.freeze([-117.269836078846, 33.226936330234025]),
    Object.freeze([-117.03203268985185, 33.43263026847296]),
  ]),
  areaSquareMiles: 80.25572738197974,
  tigerVintage: 2026,
  tigerCRS: 'EPSG:4269',
  tigerSourceURI: 'https://www2.census.gov/geo/tiger/TIGER2026/PLACE/tl_2026_06_place.zip',
  tigerSourceSHA256: '4f1475be8db892b1d4894011846c5c857fe445bf876e470003170cd333d68032',
  overlapSHA256: '05cdc3bd2aed61349ef5b0dd7b65307b169d9184105ec5d151a8147b4825ff7a',
});
export const DISCLAIMER = 'Approximate district boundary from San Diego County property-tax fund mapping, retrieved December 24, 2026 (effective date unavailable). Place intersections use 2026 Census TIGER/Line boundaries. Geographic overlap does not establish water or sewer service, fee applicability, assessment, payment, or a zero charge. The two service-category layers contain the same boundary; no separate service footprint is verified. CDPs are not incorporated municipal fee authorities. The place list does not cover all unincorporated territory. Near boundaries, confirm jurisdiction with the provider.';
export const HOLDS = Object.freeze([Object.freeze({
  agencyName: 'Fallbrook Public Utility District',
  layer: 324,
  fund: 624000,
  status: 'invalid_geometry_held',
  reason: 'Ring self-intersection at -117.279562636311, 33.4121349713241.',
  sourceURI: 'https://gis-public.sandiegocounty.gov/arcgis/rest/services/LAFCO/lafco_special_dist/MapServer/324',
  rawSHA256: 'daf7129ebe5c97dc3a1ccef9bb6b9451dd2c672d2ba2e42b18666181703566f3',
})]);

const hex = bytes => [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');
async function pinnedJSON(bytes, sha) {
  if (!(bytes instanceof Uint8Array)) throw new Error('Require original response bytes');
  if (hex(await crypto.subtle.digest('SHA-256', bytes)) !== sha)
    throw new Error('Unreviewed source revision');
  return JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes));
}
const REQUIRED = Object.freeze({
  '0607498': ['Bonsall', '57'], '0659248': ['Rainbow', '57'], '0623462': ['Fallbrook', '57'],
  '0653322': ['Oceanside', '25'], '0678120': ['Temecula', '25'],
});
const tolerance = 1e-9; // Floating point roundoff, not a geographic buffer.
const finite = Number.isFinite;
const same = (a, b) => a[0] === b[0] && a[1] === b[1];
function requireBoundary(condition) {
  if (!condition) throw new Error('Boundary identity or structure mismatch');
}
function requirePlace(condition) {
  if (!condition) throw new Error('Place identity or area mismatch');
}

// The exact source geometry was reviewed for topological validity separately.
// These structural checks do not heal linework or substitute for that review;
// any revision, even a structurally valid one, must pass the digest gate first.
function checkGeometry(g) {
  requireBoundary(g && ['Polygon', 'MultiPolygon'].includes(g.type));
  const polygons = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
  requireBoundary(Array.isArray(polygons) && polygons.length > 0);
  const bounds = [Infinity, Infinity, -Infinity, -Infinity];
  for (const polygon of polygons) {
    requireBoundary(Array.isArray(polygon) && polygon.length > 0);
    for (const ring of polygon) {
      requireBoundary(Array.isArray(ring) && ring.length >= 4);
      let area = 0;
      for (const [i, p] of ring.entries()) {
        requireBoundary(Array.isArray(p) && p.length === 2 && p.every(finite) &&
          Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90);
        bounds[0] = Math.min(bounds[0], p[0]);
        bounds[1] = Math.min(bounds[1], p[1]);
        bounds[2] = Math.max(bounds[2], p[0]);
        bounds[3] = Math.max(bounds[3], p[1]);
        if (i) {
          const prev = ring[i - 1], origin = ring[0];
          requireBoundary(!same(prev, p));
          area += (prev[0] - origin[0]) * (p[1] - origin[1]) -
            (p[0] - origin[0]) * (prev[1] - origin[1]);
        }
      }
      requireBoundary(same(ring[0], ring.at(-1)) && finite(area) && area !== 0);
    }
  }
  requireBoundary(bounds.every((n, i) => n === SOURCE.bounds.flat()[i]));
}

function checkedOverlap(rows) {
  requirePlace(Array.isArray(rows) && rows.length === Object.keys(REQUIRED).length);
  const seen = new Set();
  const overlap = rows.map(r => {
    requirePlace(r && typeof r.geoid === 'string' && Object.hasOwn(REQUIRED, r.geoid) &&
      !seen.has(r.geoid));
    const [name, lsad] = REQUIRED[r.geoid];
    requirePlace(r.name === name && r.lsad === lsad &&
      finite(r.sqmi) && r.sqmi > 0 && r.sqmi <= SOURCE.areaSquareMiles &&
      finite(r.percent_district) && r.percent_district > 0 && r.percent_district <= 100 &&
      finite(r.percent_place) && r.percent_place > 0 && r.percent_place <= 100 + tolerance &&
      Math.abs(r.percent_district - 100 * r.sqmi / SOURCE.areaSquareMiles) < tolerance);
    seen.add(r.geoid);
    return {
      name, geoid: r.geoid,
      areaKind: lsad === '25' ? 'incorporated_municipality' : 'census_designated_place',
      relation: r.geoid === '0678120' ? 'edge_review' : 'area_intersection',
      areaSquareMiles: r.sqmi,
      districtAreaSharePercent: r.percent_district,
      // Normalize only the independently observed ~1e-13 percentage roundoff.
      placeAreaSharePercent: Math.min(100, r.percent_place),
    };
  });
  requirePlace(overlap.reduce((sum, row) => sum + row.districtAreaSharePercent, 0) <= 100 + tolerance);
  return overlap;
}

// Also used by the build/tests to check decoded data. This does not establish
// source identity on its own; use loadDistrictOverlay for browser rendering.
export function validateDistrictSnapshot(fc, rows) {
  requireBoundary(fc?.type === 'FeatureCollection' && !fc.exceededTransferLimit &&
    !fc.properties?.exceededTransferLimit && !fc.error &&
    Array.isArray(fc.features) && fc.features.length === 1);
  const f = fc.features[0];
  requireBoundary(f?.type === 'Feature' && f.properties?.OBJECTID === SOURCE.objectId &&
    f.properties.DISTRICT === 'RAINBOW MUNICIPAL WATER DISTRICT' &&
    f.properties.FUND === SOURCE.fund);
  checkGeometry(f.geometry);
  const overlap = checkedOverlap(rows);
  return {
    source: SOURCE, disclaimer: DISCLAIMER, holds: HOLDS, overlap,
    data: {type: 'FeatureCollection', features: [{
      type: 'Feature', geometry: f.geometry,
      properties: {name: SOURCE.agencyName, kind: SOURCE.sourceKind, release: SOURCE.release},
    }]},
  };
}
const reviewed = new WeakSet();
// A verified proof must not be editable after the digest gate. MapLibre gets
// a clone so its internal GeoJSON lifecycle never mutates retained evidence.
function freezeDeep(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freezeDeep(child);
    Object.freeze(value);
  }
  return value;
}
export async function loadDistrictOverlay(geometryBytes, intersectionsBytes) {
  const [fc, rows] = await Promise.all([
    pinnedJSON(geometryBytes, SOURCE.sha256), pinnedJSON(intersectionsBytes, SOURCE.overlapSHA256),
  ]);
  const overlay = freezeDeep(validateDistrictSnapshot(fc, rows));
  reviewed.add(overlay);
  return overlay;
}
export function addDistrictOverlay(map, overlay) {
  if (!reviewed.has(overlay)) throw new Error('Require verified district overlay');
  // Separate layer and source; a failed registration must not leave a source
  // behind that prevents retry. No fee state or camera action occurs here.
  const id = 'reviewed-rainbow-district-boundary';
  const layerId = id + '-outline';
  if (map.getSource(id) || map.getLayer(layerId)) throw new Error('District overlay already registered');
  try {
    map.addSource(id, {type: 'geojson', data: structuredClone(overlay.data)});
    if (!map.getSource(id)) throw new Error('District overlay source unavailable');
    map.addLayer({
      id: layerId, type: 'line', source: id,
      layout: {visibility: 'none'},
      paint: {'line-color': '#20658d', 'line-width': 2, 'line-dasharray': [4, 2]},
    });
    if (!map.getLayer(layerId)) throw new Error('District overlay layer unavailable');
  } catch (error) {
    // Remove only the identifiers that were absent before this registration.
    // Layer removal must precede source removal (MapLibre dependency).
    if (map.getLayer(layerId)) map.removeLayer(layerId);
    if (map.getSource(id)) map.removeSource(id);
    throw error;
  }
  return id;
}
