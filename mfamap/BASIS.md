# Oakland fee estimate

This example covers new market-rate homes of one fee class on one parcel, without retained homes or a planned unit development. It excludes ADUs, projects with regulated affordable housing, SB 684 approvals, credits, vested rates, appeals, mixed uses and other fees. A missing estimate says nothing about the amount assessed or paid. The public map does not publish an assessment ledger.

## Source and date

- The [FY 2026–27 schedule](https://www.oaklandca.gov/files/assets/city/v/10/planning-amp-building/documents/pc/permit-process/zoning-fee-2026-2027-10072026.pdf#page=15) lists all 27 residential rates on physical pages 15 and 16. Page 15 retains a per-unit heading, but the individual residential rows specify square footage. September 4, 2026 is the system update date.
- Oakland’s [Impact Fee Amounts](https://www.oaklandca.gov/Planning-Building/Building-Construction-Permits-Inspections/Impact-Fees/Impact-Fee-Amounts) confirms square-foot pricing beginning September 13, 2025. The comparison date selects the fiscal year of a complete building permit application. The illustrated charges use July 1, 2026 through June 30, 2027. Payment timing is a separate question.
- The [assessment and appeal guide](https://www.oaklandca.gov/files/assets/city/v/2/planning-amp-building/documents/sp/impact-fees/impact-fee-assessment-and-appeal-information.pdf) on pages 1 and 2 identifies the approved changes, housing exemptions and differing treatment of transportation and capital improvements.
- See [Chapter 15.72](https://www.oaklandca.gov/files/assets/city/v/1/planning-amp-building/documents/ad/impact-fees/amendments-to-chapter-15.72-affordable-housing-impact-fees.pdf) sections .030, .040(C) and .050(A) on pages 2 to 5 for the affordable housing calculation. See [Chapter 15.74](https://www.oaklandca.gov/files/assets/city/v/1/planning-amp-building/documents/ad/impact-fees/amendments-to-chapter-15.74-transportation-and-capital-improvements-impact-fees.pdf) sections .030, .040(C) and .050(C) on pages 2 to 4 for the other two charges. Read the inserted and struck text as marked. The old per-unit formula is struck out.
- The [administrative manual](https://www.oaklandca.gov/files/assets/city/v/3/planning-amp-building/documents/sp/impact-fees/impact-fee-administrative-regulations-and-manual-affordable-housing-transportation-capital-improvements.pdf) sections III.C, IV.A, IV.B and Appendix C describe exemptions, split locations and use classes. The general formula on its printed page 9 does not distinguish programs. The chapter-specific formulas, the manual’s printed page 7 exemption lists and the city guide identify which charges receive the housing deductions.

## Calculating a hypothetical project

Use total finished, usable interior residential square feet for all proposed homes. Exclude common space, balconies, garages and unfinished areas. Calculate each lot separately. An attached horizontal row with shared side walls uses the townhome class. A single detached home on its own parcel uses the single-family class. A two-home count alone does not establish the townhome classification.

If removals apply, enter only homes and areas qualifying under both chapters on this parcel. These can include qualifying removals in the preceding five years or authorized for the proposed construction. The estimate requires positive net increases in both homes and area. Net additional residential area equals new area less eligible removed area. The number of new units determines the new parcel total because the model excludes retained homes.

1. Apply the capital and transportation rates to net additional residential area.
2. Apply the affordable housing rate separately. Zone 3 has a published zero rate this year. Outside a planned unit development, two through four homes on the parcel are exempt from this housing fee. A single attached or detached home on its own lot is also exempt through 1,750 square feet. Above that threshold, use the entire qualifying area.
3. For five or more homes, deduct the actual combined area of the four smallest from net additional residential area for housing only. Do not estimate those four areas from the mean. The four-home sum times the home count may not exceed four times the gross new area. An absent or invalid value leaves the two known charges visible and withholds the subtotal where the housing rate is positive.
4. Multiply integer square feet by integer cents per square foot. Six 2,000-square-foot multifamily homes use 12,000 square feet for capital and transportation and 4,000 for housing. The subtotals are $185,880 in Zone 1, $147,920 in Zone 2 and $18,240 in Zone 3.

## Location

The [city Impact Fee Zones layer](https://gismaps.oaklandca.gov/server/rest/services/Planning_and_Zoning_Controls/FeatureServer/21) supplies three polygon features with a named zone for each. The static city GeoJSON is checked byte-for-byte before use. The public map leaves about 50 feet on both sides of all outlines, including holes. Bounds near the southern edge of the published map remain outside the preview. This buffer is a review convention for approximate GIS boundaries.

Each [city parcel query](https://services.arcgis.com/9tC74aDHuml0x5Yz/ArcGIS/rest/services/Oakland_Parcels_Public/FeatureServer/0) is independent. A whole-parcel match requires a unique valid polygon or multipolygon containing the point, clear of every zone outline and within a single zone. Shared or inconsistent results require review. A missing or unavailable parcel service allows a labeled point-only example where the zone is clear. A project crossing zones requires a separate calculation by portion under section IV.B.

The [city’s printed map](https://www.oaklandca.gov/files/assets/city/v/1/planning-amp-building/documents/sp/impact-fees/impact-fee-rate-sheet-and-zone-map.pdf#page=2) provided an independent geographic comparison. Its older rate table is unused. The separate private comparison applied an additional 50-foot margin to the georeferenced printed outlines. The public map applies the buffer to the GIS outlines only. In a synthetic grid and boundary sample, all 829 positive in-bounds point labels and all 759 positive in-bounds parcel labels agreed with the printed map. Of those, 30 points and one synthetic parcel would also have required review under the separate printed-line margin.

## Verification

Run `node --test zoning.test.cjs worker.test.mjs` from this directory. It requires the app and the unchanged public GeoJSON. No network or parcel data is needed.
