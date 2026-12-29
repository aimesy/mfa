import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {
  SOURCE, DISCLAIMER, HOLDS, validateDistrictSnapshot, loadDistrictOverlay, addDistrictOverlay,
} from './district-overlay.mjs';

const raw = await readFile(new URL('./rainbow-district.geojson', import.meta.url));
const intersections = await readFile(new URL('./rainbow-place-intersections.json', import.meta.url));
const fc = JSON.parse(raw);
const rows = JSON.parse(intersections);
const clone = value => structuredClone(value);
const digest = x => createHash('sha256').update(x).digest('hex');

test('exact public bytes, named sources and reviewed jurisdiction only', async () => {
  assert.equal(digest(raw), SOURCE.sha256);
  assert.equal(digest(intersections), SOURCE.overlapSHA256);
  const overlay = await loadDistrictOverlay(raw, intersections);
  assert.equal(overlay.source.effectiveDate, null);
  assert.equal(overlay.source.tigerVintage, 2026);
  assert.equal(overlay.source.areaCRS, 'EPSG:3310');
  assert.equal(overlay.source.fund, 667000);
  assert.deepEqual(overlay.source.layers, [272, 364]);
  assert.equal(overlay.source.areaSquareMiles, 80.25572738197974);
  assert.deepEqual(overlay.source.bounds, [
    [-117.269836078846, 33.226936330234025], [-117.03203268985185, 33.43263026847296],
  ]);
  assert.match(DISCLAIMER, /effective date unavailable/);
  assert.match(DISCLAIMER, /does not establish water or sewer service, fee applicability, assessment, payment, or a zero charge/);
  assert.match(DISCLAIMER, /not cover all unincorporated territory/);
  assert.equal(HOLDS[0].status, 'invalid_geometry_held');
  assert.notEqual(HOLDS[0].rawSHA256, SOURCE.sha256);
  assert.equal(overlay.data.features.length, 1);
  assert.deepEqual(overlay.data.features[0].geometry, fc.features[0].geometry);
  assert.deepEqual(Object.keys(overlay).sort(), ['data', 'disclaimer', 'holds', 'overlap', 'source']);
  assert.deepEqual(Object.keys(overlay.data.features[0].properties).sort(), ['kind', 'name', 'release']);
  assert.equal(overlay.data.features[0].properties.kind, 'property_tax_fund_district_boundary');
  // Do not expose raw held geometry, service, account, parcel, or fee facts.
  assert.equal('geometry' in HOLDS[0], false);
});
test('municipality/CDP classification, area-only intersection and sliver review', async () => {
  const {overlap} = await loadDistrictOverlay(raw, intersections);
  assert.equal(overlap.length, 5);
  assert.deepEqual(overlap.filter(r => r.areaKind === 'census_designated_place').map(r => r.name).sort(),
    ['Bonsall', 'Fallbrook', 'Rainbow']);
  const oceanside = overlap.find(r => r.name === 'Oceanside');
  assert.equal(oceanside.areaKind, 'incorporated_municipality');
  assert.equal(oceanside.relation, 'area_intersection');
  assert.ok(Math.abs(oceanside.areaSquareMiles - 1.3438439568654907) < 1e-9);
  const temecula = overlap.find(r => r.name === 'Temecula');
  assert.equal(temecula.relation, 'edge_review');
  assert.ok(temecula.areaSquareMiles > 0 && temecula.areaSquareMiles < 0.001);
  // 100.0000000000001 is the pinned intersection's floating point roundoff.
  assert.equal(overlap.find(r => r.name === 'Rainbow').placeAreaSharePercent, 100);
  for (const r of overlap) {
    assert.deepEqual(Object.keys(r).sort(),
      ['areaKind', 'areaSquareMiles', 'districtAreaSharePercent', 'geoid', 'name', 'placeAreaSharePercent', 'relation']);
    assert.ok(r.placeAreaSharePercent > 0 && r.placeAreaSharePercent <= 100);
  }
});
test('fail closed on changed bytes, wrong input types and even plausible new revisions', async () => {
  for (const [a, b] of [
    [Buffer.from(raw.toString() + ' '), intersections],
    [raw, Buffer.from(intersections.toString() + ' ')],
    [Buffer.from(JSON.stringify({type: 'FeatureCollection', features: []})), intersections],
  ]) await assert.rejects(loadDistrictOverlay(a, b), /Unreviewed source revision/);
  await assert.rejects(loadDistrictOverlay(raw.toString(), intersections), /Require original response bytes/);
  await assert.rejects(loadDistrictOverlay(raw, intersections.toString()), /Require original response bytes/);
});
test('reject incomplete or malformed district objects without fixing geometry', () => {
  for (const mutate of [
    x => x.exceededTransferLimit = true,
    x => x.properties = {exceededTransferLimit: true},
    x => x.features.push(clone(x.features[0])),
    x => x.features[0].properties.OBJECTID = 41,
    x => x.features[0].properties.FUND = 624000,
    x => x.features[0].geometry = {type: 'Point', coordinates: [0, 0]},
    x => x.features[0].geometry.coordinates = [],
    x => x.features[0].geometry.coordinates[0][0].pop(),
    x => x.features[0].geometry.coordinates[0][0][2] = [Infinity, 0],
    x => x.features[0].geometry.coordinates[0][0][2] = clone(x.features[0].geometry.coordinates[0][0][1]),
    x => x.features[0].geometry.coordinates[0][0][2] = [0, 0],
  ]) {
    const invalid = clone(fc);
    mutate(invalid);
    assert.throws(() => validateDistrictSnapshot(invalid, rows), /Boundary identity or structure mismatch/);
  }
});
test('reject wrong place identifiers, types, nonfinite and inconsistent overlap values', () => {
  for (const mutate of [
    x => x.pop(),
    x => x[1] = clone(x[0]),
    x => x[0].geoid = '__proto__',
    x => x[0].lsad = '25',
    x => x[0].sqmi = 0,
    x => x[0].sqmi *= 2,
    x => x[0].percent_district = NaN,
    x => x[0].percent_district = 1000,
    x => x[0].percent_place = 100.01,
    x => x[0].percent_place = null,
    x => x[0].percent_place = -1,
  ]) {
    const invalid = clone(rows);
    mutate(invalid);
    assert.throws(() => validateDistrictSnapshot(fc, invalid), /Place identity or area mismatch/);
  }
});
function mapFixture() {
  const calls = [], sources = new Map(), layers = new Map();
  const map = {
    getSource: id => sources.get(id),
    getLayer: id => layers.get(id),
    addSource: (id, spec) => { calls.push('addSource'); sources.set(id, spec); },
    addLayer: layer => { calls.push('addLayer'); layers.set(layer.id, layer); },
    removeLayer: id => { calls.push('removeLayer'); layers.delete(id); },
    removeSource: id => { calls.push('removeSource'); sources.delete(id); },
  };
  return {map, calls, sources, layers};
}
test('separate layer only; initially hidden, no calculator or camera writes', async () => {
  const {map, calls, sources, layers} = mapFixture();
  const overlay = await loadDistrictOverlay(raw, intersections);
  assert.throws(() => addDistrictOverlay(map, validateDistrictSnapshot(fc, rows)), /verified district overlay/);
  const id = addDistrictOverlay(map, overlay);
  assert.deepEqual(calls, ['addSource', 'addLayer']);
  assert.equal(layers.get(id + '-outline').layout.visibility, 'none');
  assert.equal(layers.get(id + '-outline').source, id);
  assert.equal(sources.get(id).data.features.length, 1);
  assert.throws(() => addDistrictOverlay(map, overlay), /already registered/);
});
test('registration rollback and retry after thrown or silently failed layer addition', async () => {
  const overlay = await loadDistrictOverlay(raw, intersections);
  for (const behavior of ['throws', 'silent', 'afterCreate']) {
    const {map, calls, sources, layers} = mapFixture();
    const addLayer = map.addLayer;
    map.addLayer = l => {
      if (behavior === 'throws') throw new Error('map error');
      if (behavior === 'afterCreate') {
        addLayer(l);
        throw new Error('map error');
      }
    };
    assert.throws(() => addDistrictOverlay(map, overlay));
    assert.equal(sources.size, 0);
    assert.equal(layers.size, 0);
    assert.equal(calls.at(-1), 'removeSource');
    if (behavior === 'afterCreate') assert.equal(calls.at(-2), 'removeLayer');
    map.addLayer = addLayer;
    assert.doesNotThrow(() => addDistrictOverlay(map, overlay));
  }
});

test('verified Rainbow proof is deeply immutable; map receives an independent mutable clone',async()=>{
 const o=await loadDistrictOverlay(raw,intersections);assert(Object.isFrozen(o.data.features[0].geometry.coordinates[0][0]));assert.throws(()=>{o.data.features[0].geometry.coordinates=[];},TypeError);assert.throws(()=>{o.overlap[0].name='wrong';},TypeError);
 const first=mapFixture(),second=mapFixture(),id=addDistrictOverlay(first.map,o);first.sources.get(id).data.features[0].geometry.coordinates=[];addDistrictOverlay(second.map,o);assert.deepEqual(second.sources.get(id).data.features[0].geometry,fc.features[0].geometry);
});
