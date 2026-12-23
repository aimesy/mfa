import assert from "node:assert/strict";
import {classifyRow,categoryMatches} from "../lib/taxonomy.js";
import {reviewedSanDiegoTaxonomy} from "../lib/san-diego-collection-taxonomy.js";
const fixtures = [
  [
    {
      "source_id": "city-of-san-diego-2020-21-6ceb9c8c",
      "source_sha256": "6ceb9c8c9e1f1aeae397b79a6a17f783d2d9fdefc379cee8f687e21b10e60bcf",
      "fee_program": "North Park UIF (Fund 400112)",
      "fiscal_year": "2020-21",
      "physical_pdf_page": "11",
      "internal_identifier": "Funds Listing and Status as of 6/30/21 / fund 400112 / North Park UIF",
      "record_id": "city-of-san-diego-2020-21-north-park-uif-fund-400112-total_fees_collected",
      "receiving_entity": "City of San Diego",
      "measure": "total_fees_collected",
      "fee_category": "unknown"
    },
    {
      "cat": "combined/",
      "law": "mfa",
      "area": "area",
      "areaName": "North Park"
    }
  ],
  [
    {
      "source_id": "review-s2-0880301c0afc8e23",
      "source_sha256": "0880301c0afc8e23c1dfa61a6ae483e1760585fc2b73b3a45ad4a811ea3c4128",
      "fee_program": "Habitat Acquisition Fund (Fund 200401)",
      "fiscal_year": "2018-19",
      "physical_pdf_page": "11",
      "internal_identifier": "Attachment1/FundsListingandStatusasof6/30/19/Item11/Funds200401/Fees Collected during the Fiscal Year Ended 6/30/19",
      "record_id": "review-s2-0880301c0afc8e23-p11-item11-c02-total_fees_collected",
      "receiving_entity": "City of San Diego",
      "measure": "total_fees_collected",
      "fee_category": "unknown"
    },
    {
      "cat": "environment/habitat",
      "law": "other",
      "area": "",
      "areaName": ""
    }
  ],
  [
    {
      "source_id": "annual-6e990ba8034fcded4b",
      "source_sha256": "6e990ba8034fcded4bc0f1f33ba633481a2edeb16c6a355c635846e7ad8d147c",
      "fee_program": "Citywide Mobility DIF (400888)",
      "fiscal_year": "2022-23",
      "physical_pdf_page": "2",
      "internal_identifier": "Citywide Mobility DIF (400888) / Fees Collected during the Fiscal Year / 2022-23",
      "record_id": "annual-6e990ba8034fcded4b-6c0de3ca2302fb",
      "receiving_entity": "City of San Diego",
      "measure": "total_fees_collected",
      "fee_category": "unknown"
    },
    {
      "cat": "transport/",
      "law": "mfa",
      "area": "agency-wide",
      "areaName": ""
    }
  ],
  [
    {
      "source_id": "annual-4b2b15bf696d0fec9c",
      "source_sha256": "4b2b15bf696d0fec9c1e345bec793c708105552ebc4ba2a7ca37ad2b0791dbf7",
      "fee_program": "Active Trans in Lieu Fee-Comm of Concern (400876)",
      "fiscal_year": "2023-24",
      "physical_pdf_page": "2",
      "internal_identifier": "Active Trans in Lieu Fee-Comm of Concern (400876) / Fees Collected during the Fiscal Year / 2023-24",
      "record_id": "annual-4b2b15bf696d0fec9c-77541cf9463a1d",
      "receiving_entity": "City of San Diego",
      "measure": "total_fees_collected",
      "fee_category": "unknown"
    },
    {
      "cat": "transport/active",
      "law": "mfa",
      "area": "area",
      "areaName": "Mobility Zone 4; eligible Zones 2–3 opt-ins"
    }
  ],
  [
    {
      "source_id": "annual-6e990ba8034fcded4b",
      "source_sha256": "6e990ba8034fcded4bc0f1f33ba633481a2edeb16c6a355c635846e7ad8d147c",
      "fee_program": "Citywide Fire DIF (400885)",
      "fiscal_year": "2022-23",
      "physical_pdf_page": "2",
      "internal_identifier": "Citywide Fire DIF (400885) / Fees Collected during the Fiscal Year / 2022-23",
      "record_id": "annual-6e990ba8034fcded4b-0fe443fac6936a",
      "receiving_entity": "City of San Diego",
      "measure": "total_fees_collected",
      "fee_category": "unknown"
    },
    {
      "cat": "safety/fire",
      "law": "mfa",
      "area": "agency-wide",
      "areaName": ""
    }
  ]
];
for (const [r, expected] of fixtures) {
 assert.deepEqual(reviewedSanDiegoTaxonomy(r),expected);
 const got=classifyRow(r);assert.equal(got.cat,expected.cat);assert.equal(got.law,expected.law);assert.equal(got.area,expected.area);assert.equal(got.areaName,expected.areaName);
 assert.ok(categoryMatches(new Set([expected.cat.split("/")[0]]),got.cat));
 for(const key of ["receiving_entity","measure","source_id","source_sha256","fee_program","fiscal_year","physical_pdf_page","internal_identifier","record_id"])assert.equal(reviewedSanDiegoTaxonomy({...r,[key]:r[key]+"-mismatch"}),null);
 assert.equal(classifyRow({...r,fee_namespace:"parks",fee_subcategory:"land"}).cat,"parks/land");
}
assert.equal(reviewedSanDiegoTaxonomy({receiving_entity:"City of Example",fee_program:"Citywide Mobility DIF",fee_category:"unknown"}),null);
console.log("San Diego historical fee category regression passed");
