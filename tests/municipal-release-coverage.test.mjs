import assert from 'node:assert/strict';
import {municipalReleaseCoverage as tally, municipalYearIndex} from '../lib/municipal-release-coverage.js';
const t=(s,n=[])=>[s==='collections'?n:[],s==='fund collections'?n:[],s==='other fund figures'?['City B']:[],null,false,s];
const years=['2024-25','2025-26'];
const index={A:{names:['City A'],years:{'2024-25':t('before'),'2025-26':t('collections',['City A'])}},B:{names:['City B'],years:{'2024-25':t('fund collections',['City B']),'2025-26':t('other fund figures')}}};
const a=tally(index,['A','B'],years,['A','B'],years);
assert.equal(a.total.applicable,3);assert.equal(a.total.strict,2);assert.equal(a.total['other fund figures'],1);assert.equal(a.total.before,1);
assert.equal(tally(index,['A','B'],years,['A'],['2025-26']).total.strict,1);
assert.equal(tally(index,['A','B'],years,['B'],['2025-26']).total.strict,0);
assert.equal(tally(index,['A','B'],years,[],years).total.applicable,0);
assert.equal(tally(index,['A','C'],years,['A'],years),null);
assert.equal(tally(index,['A','B'],years,['A'],['2026-27']),null);
const broken=structuredClone(index);broken.B.years['2025-26']=t('collections');assert.equal(tally(broken,['A','B'],years,['A'],years),null);
const bad=structuredClone(index);bad.B.years['2025-26'][5]='unknown';assert.equal(tally(bad,['A','B'],years,['A'],years),null);
assert.equal(municipalYearIndex(index,'2024-25').aliases.get('City A').agency,'A');
for (const patch of [
  i=>i.B.names.push('City A'), // ambiguous across municipalities
  i=>i.B.names=[null],
  i=>i.B.years[years[0]]=null,
  i=>i.B.years[years[1]][3]='unsupported-kind',
  i=>i.B.years[years[1]][2]=[],
  i=>i.B.years[years[1]][2]=[123],
  i=>delete i.B.years[years[0]],
]) {
  const malformed=structuredClone(index);patch(malformed);
  assert.equal(municipalYearIndex(malformed,'2024-25'),null);
  assert.equal(tally(malformed,['A','B'],years,['A'],years),null);
}
assert.equal(tally(index,['A','B'],years,['A'],[years[0],years[0]]),null);
console.log('PASS: strictly separated collections, before-incorporation, fund-only and other evidence, scope/year selection and malformed/mismatched release fail closed.');

