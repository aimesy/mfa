import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {rowProblems, parseSchedules, filterSchedules, scheduleCoverage, scheduleCategory, scheduleYearEvidence, rateValue, scheduleComparisonKey, scheduleStats, scheduleSubtotals, buildSchedules, sortSchedules} from '../lib/schedules.js';
import {toCsv} from '../lib/csv.js';
const sun='sunnyvale-133400522898';
const mv='mountain-view-5d2139439864';
const fiscal='Fiscal Year 2026-27';
const sunny={agency:'City of Sunnyvale',agency_as_printed:'City of Sunnyvale',county:'Santa Clara',entity_type:'city',rate_status:'adopted',date_as_printed:fiscal,review_status:'verified',source_id:sun,source_sha256:'1334005228981d5405705985d72022431d34faf8664b911896000af541abec3e',official_source_url:'https://www.sunnyvale.ca.gov/home/showpublisheddocument/6569/639180032282870000',basis:'per_square_foot'};
const r=(tail,fee_program,purpose_category,normalized_fee_type,rate,land_use_class,land_use_as_printed,conditions,unit,pg)=>({...sunny,schedule_row_id:sun+tail,fee_program,purpose_category,normalized_fee_type,rate,rate_as_printed:'$'+rate,land_use_class,land_use_as_printed,applicability_conditions:conditions,unit_as_printed:unit,physical_pdf_page:pg,printed_page:pg,row_as_printed:land_use_as_printed+' $'+rate+' '+unit});
const parks=[r('-p13-009','Park Dedication In-Lieu Fee','parks','parkland_in_lieu_fee','135.00','residential_unspecified','Residential Subdivisions','Average fair market value. Not to exceed $60,000 for Dual Urban Opportunity Lot Splits.','Value Per Sq. Ft.','13'),r('-p13-010','Park Dedication In-Lieu Fee','parks','parkland_in_lieu_fee','135.00','residential_multifamily','Multi-Family Residential Rental Housing','Average fair market value. Not to exceed $35,000 for Single Room Occupancy and efficiency apartments.','Value Per Sq. Ft.','13')];
const housing=[r('-p14-012','Housing Impact Fee for Nonresidential Developments','affordable_housing','development_impact_fee','13.00','other_nonresidential','Office/R&D Projects','First 25,000 net new sq. ft. of project. Parking structures and amenity buildings exempt.','Per Applicable Sq. Ft.','14'),r('-p14-017','Housing Impact Fee For Rental Housing','affordable_housing','development_impact_fee','13.00','residential_multifamily','Small Rental Projects (four to seven units)','Net new habitable sq. ft. in rental projects approved between 9/14/15 and 11/7/19.','Per Applicable Sq. Ft.','14'),r('-p14-019','Rental Housing In-Lieu Fee','affordable_housing','housing_in_lieu_fee','16.50','residential_multifamily','Small Rental Projects (three to six units)','Net new habitable sq. ft. in rental projects approved on or after 11/7/19.','Per Applicable Sq. Ft.','14')];
const mountain={...parks[0],agency:'City of Mountain View',agency_as_printed:'City of Mountain View',source_id:mv,source_sha256:'5d2139439864d88752dbb9bf1628fdc1690ec61c6be8a9ef1aa1fe7258be76a9',official_source_url:'https://developmentpermits.mountainview.gov/about-permits/fees-development',schedule_row_id:'mountain-view-range-fixture',fee_program:'Park Land Dedication In-Lieu Fee',land_use_class:'residential_unspecified',land_use_as_printed:'Low Density (1-6 du/acre)',basis:'land_value_per_acre',rate:'',rate_as_printed:'$6.9 to $9.1 million',unit_as_printed:'Per Acre',row_as_printed:'Low Density (1-6 du/acre) $160 to $210 $6.9 to $9.1 million',date_as_printed:'Effective August 22, 2026',effective_date:'2026-08-22',physical_pdf_page:'1'};
// A display-only fixture, not a claim about the exact page or a released rate.
// Range cannot become $0 or a dollar charge. Do not add mutually exclusive
// lot-split and rental paths or grandfathered and BMR alternative rates.
for(const a of [...parks,...housing,mountain]) assert.deepEqual(rowProblems(a),[]);
assert.equal(scheduleCategory(mountain),'parks/land'); assert.equal(rateValue(mountain),null);
assert.equal(scheduleCategory(parks[0]),'parks/land');assert.equal(scheduleCategory(parks[1]),'parks/land');
assert.equal(scheduleCategory(housing[0]),'housing/linkage');assert.equal(scheduleCategory(housing[1]),'housing/impact');assert.equal(scheduleCategory(housing[2]),'housing/inclusionary');
const rows=[...parks,...housing,mountain]; const selected=filterSchedules(rows,{category:'parks/land'});
assert.deepEqual(selected.map(x=>x.schedule_row_id),[parks[0].schedule_row_id,parks[1].schedule_row_id,mountain.schedule_row_id]);
assert.equal(filterSchedules(rows,{category:'parks',entity:'municipal:city',fy:'2026-27'}).length,3);
assert.equal(filterSchedules(rows,{category:'housing'}).length,3);
for(const cat of ['housing/linkage','housing/impact','housing/inclusionary']) assert.equal(filterSchedules(rows,{category:cat,fy:'2026-27'}).length,1);
assert.equal(filterSchedules(rows,{category:'parks/land',scope:'residential/multifamily'}).length,1);
assert.equal(scheduleStats(selected).priced,2);assert.equal(scheduleStats(selected).unpriced,1);assert.deepEqual(scheduleSubtotals(rows),[]);
assert.notEqual(scheduleComparisonKey(parks[0]),scheduleComparisonKey(housing[0]));
assert.notEqual(scheduleComparisonKey(parks[0]),scheduleComparisonKey(mountain));
const roster=[{name:'City of Sunnyvale',cls:'municipal',county:'Santa Clara',type:'city'}];
assert.equal(scheduleCoverage(roster,rows,'2026-12-22').records[0].dated,5);
assert.equal(scheduleCoverage(roster,rows,'2027-07-01').records[0].dated,0);
assert.equal(scheduleCategory({...parks[0],purpose_category:'transportation',fee_program:'Peery Park Transportation Impact Fee',normalized_fee_type:'development_impact_fee'}),'transport/');
assert.equal(scheduleCategory({...parks[0],fee_program:'Parks Fee',normalized_fee_type:'development_impact_fee'}),'parks/');
assert.equal(scheduleCategory({...housing[0],fee_program:'Affordable Housing',land_use_class:'unknown',land_use_as_printed:''}),'housing/');
assert.equal(scheduleCategory({...housing[0],fee_program:'Housing Impact Fee for Nonresidential Development and Rental Housing',land_use_class:'residential_multifamily',land_use_as_printed:'Large rental projects'}),'housing/impact');
// Exercise the complete immutable data release when provided, including
// existing historical rows; the current FY records must not disappear.
if (process.env.MFA_AUDIT_CSV) {
 const data=parseSchedules(readFileSync(process.env.MFA_AUDIT_CSV,'utf8'));
 const s=data.rows.filter(x=>x.agency==='City of Sunnyvale');
 const m=data.rows.filter(x=>x.agency==='City of Mountain View');
 const current=filterSchedules(s,{fy:'2026-27',category:'parks/land'});
 assert.equal(current.filter(x=>x.source_id===sun).length,2);
 assert.deepEqual(current.filter(x=>x.source_id===sun).map(x=>x.rate),['135.00','135.00']);
 const scope=filterSchedules(s,{fy:'2026-27',category:'housing'}).filter(x=>x.source_id===sun);
 assert.equal(scope.length,10);assert.equal(filterSchedules(scope,{category:'housing/linkage'}).length,6);
 assert.equal(filterSchedules(scope,{category:'housing/impact'}).length,2);assert.equal(filterSchedules(scope,{category:'housing/inclusionary'}).length,2);
 assert.equal(filterSchedules(s,{category:'parks/land'}).filter(x=>x.source_id!==sun).length,2);
 const before=buildSchedules(s); assert.equal(before.rows.length,s.length);
 const covered=scheduleCoverage(roster,[...current,...scope],'2026-12-22').records[0];assert.equal(covered.dated,12);
 assert.equal(s.filter(x=>x.purpose_category==='parks'&&!x.rate).length,0);
 assert.equal(filterSchedules(m,{category:'housing/linkage'}).filter(x=>x.source_id===mv).length,4);
 const exported=toCsv(['schedule_row_id','fee_program','rate_as_printed','unit_as_printed','applicability_conditions'],sortSchedules(current,{col:'rate',dir:'desc'}));
 assert.ok(exported.includes('$135.00'));assert.ok(exported.includes('Value Per Sq. Ft.'));assert.ok(exported.includes('Not to exceed $35,000'));
}
console.log('Sunnyvale/Mountain View schedule category regression passed');
