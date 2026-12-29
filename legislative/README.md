# Legislative districts

`districts.json` lists, for each agency the viewer knows, the California
Assembly (80) and Senate (40) districts its territory touches. It drives the
district filter through `lib/districts.js`.

- Districts: the 2021 Citizens Redistricting Commission maps, in effect from
  the 2022 election, from Census TIGER/Line 2026. Fiscal years before 2022-23
  were collected under the 2011 maps; the filter always uses the current map.
- Cities, counties and K–12 school districts use TIGER/Line 2026 polygons. A
  district counts when the polygons overlap by at least 1 square meter in
  California Albers (EPSG:3310), and only then: a 2020 block of the next
  county whose interior point now falls inside the polygon adds no district.
- Community college districts, special districts and joint powers authorities
  use the polygons named in `sources.csv`. A district counts
  when a 2020 census block whose interior point lies inside the polygon
  belongs to it, or when the polygon, shrunk by 50 meters because these
  layers do not share TIGER's edges, still overlaps it by 10,000 square
  meters or by 0.5% of the agency's area, whichever is smaller. A district
  found only by area holds none of the agency's residents, so it is an edge
  contact. Roster agencies are matched only on exact name and county; the
  rest are left unmapped.
- `share` is the fraction of the agency's 2020 residents in the districts
  listed, from block interior points and the Commission's block equivalency
  files. `area_share` is the fraction of its area. Under 1% of residents, or
  none, is an edge contact.
- `lib/districts.js` matches a name only to a record in the county the
  caller names, so a roster agency the build did not map never takes a
  namesake's districts in another county.

`sources.csv` has one row for every agency whose boundary is not its own
TIGER polygon: the basis, the layer, the feature ids and a note.

## Matching agencies and publications

City, county and K–12 names must match the agency type and any supplied
county. The roster includes K–12 entries labeled simply `school_district`.
A current polygon that belongs to a different county or school level does
not establish the boundary of a former district. School coverage counts
roster names. Two roster names can describe the same area.

The [Foundation for California Community Colleges](https://foundationccc.org/our-work/system-support/sustaining-systemwide-infrastructure/fusion/ccc-gis/)
publishes the [district layer](https://services6.arcgis.com/XNnWmtFBLgSx99Bz/arcgis/rest/services/CCC_ArcGIS__Map_Bundle/FeatureServer/4)
used for the 72 geographic community college districts. The build checks
the name, the administrative county in the CDS code and the presence of
census blocks in that county. Calbright has no geographic district here.

Two fund reports illustrate how to check the issuer. The 2021–22 Liberty
report on lis.libertysd.org belongs to [Liberty Elementary in Sonoma
County](https://www.cde.ca.gov/sdprofile/details.aspx?cds=49707970000000).
The 2024–25 Washington Unified report on washingtonunified.org belongs to
[Washington Unified in Fresno County](https://sd.cde.ca.gov/schooldirectory/details?cdscode=10767780000000).
The checks use the district's own report and its state directory entry.

Some unqualified names belong to more than one agency. For example,
Washington Unified occurs in both Fresno and Yolo counties. When a
publication supplies the missing county, the viewer checks its recipient,
source ID and SHA-256 in `lib/districts.js`. A shared publication with
several recipients has no single Assembly or Senate district. Its original
label remains available as an unmapped document. The viewer excludes
these labels from its lists of agencies and geographic totals.

Released schedule publications may use a different spelling or abbreviation of
a geographic entity. For the reviewed variants, the source ID, content hash,
printed recipient, county and type must agree with the existing boundary
record. For example, the Groveland Community Service District draft study and
state wastewater survey use a singular wording for Groveland Community Services
District in Tuolumne County. Only their exact release identities are linked; a
new or altered source still requires review. This mapping supplies geography,
not a conclusion about the area liable for a fee.

[The unmapped release census](./unmapped-release-agencies.json) records the
exact source and rate identities without a reviewed boundary match as of the
December 27, 2026 data release. They remain available as Not mapped, without
inventing a district or inferring the county as a substitute. The release
regression checks this set by source ID and content hash; each added or
resolved identity requires an explicit review rather than a numerical
exception threshold.

## Special district boundaries

Where a district has a [Board of Equalization tax rate area](https://www.boe.ca.gov/proptaxes/sprdcont.htm)
crosswalk, the build checks its county, district code, category and exact
name, then joins the six-digit tax area codes to polygons from the same
roll year. It dissolves the areas before assigning census blocks. The two
service URLs and the identifying fields appear in `sources.csv`. These
layers supply geography only. They contain no fee amounts in this build.

- [Dixon and Vacaville](https://solanolibrary.com/wp-content/uploads/2020/11/2019-02-14-Gov.Board_.SuppDocs-1.pdf#page=11)
  use the library category. School polygons with similar names are separate.
  Vacaville uses the 2025 roll because the 2026 district table lists area
  091112 without a corresponding polygon.
- [Carpinteria Sanitary District](https://carpsan.com/wp-content/uploads/2025/12/ACFR-2024.pdf#page=5)
  crosses the Santa Barbara–Ventura line. Both portions use the 2025 roll.
  The 2026 Ventura agency table returned county code 33 instead of 56.
- [Ceres](https://www.stanislauslafco.org/PDF/Notices/CeresFPD.Resos.pdf#page=22)
  includes unincorporated land. [Williams](https://www.colusalafco.org/files/4f9ec04fa/city_of_williams_msr_soi_hearing_draft__fwb_1_24_d3.pdf#page=14)
  distinguishes the fire district from the joint authority that also serves the city.
- The [Riverside flood district](https://rcflood.org/geographic-information-systems)
  covers its western zones. Contra Costa’s flood district appears in all
  1,142 county tax areas on the 2026 roll.
- [Adelanto](https://cms3.revize.com/revize/adelanto/Documents/Bids/2025/May/RFP_%20Water%20Distribution%20Operation%20and%20Maintenance.pdf#page=3)
  describes the city limits as the Public Utility Authority service area.
  [Monterey County and its cities](https://www.tamcmonterey.org/files/0a2451d25/RDIF%2B2024%2BAudit%2BReport.pdf#page=6)
  participate in the countywide Regional Development Impact Fee program.
- The [Foothill/Eastern](https://www.thetollroads.com/media/otfpnstz/2024-fe-audited-financial-statement.pdf#page=14)
  and [San Joaquin Hills](https://thetollroads.com/media/e0tl4x2q/2022_sjhca_continuing_disclosure_report_final.pdf#page=24)
  corridor agencies use different member-city lists. These approximations
  omit the unincorporated part of Orange County. Other member-area
  approximations include [Victor Valley](https://www.vvwraca.gov/home/showpublisheddocument/1220/639089243117070000#page=29)
  and the [Bizz Johnson interchange](https://roseville.novusagenda.com/agendapublic/AttachmentViewer.ashx?AttachmentID=18125&ItemID=7147#page=16).
- Industry Public Utilities Commission uses the water purveyor area
  called `CITY OF INDUSTRY` in [Los Angeles County Public Works
  layer 9](https://dpw.gis.lacounty.gov/dpw/rest/services/GIS_Web_Services/MapServer/9).
  The [operator’s coverage map](https://lapuentewater.com/water-service/water-service-coverage-area/)
  distinguishes that system from La Puente Valley County Water District’s
  own water service. The City of Industry retains its municipal boundary.
- The [Mariposa 2026 roll](https://services7.arcgis.com/iwxhJVOFEKDxO7gk/arcgis/rest/services/Mariposa_2026_Roll_Year/FeatureServer)
  identifies four tax areas in County Service Area 1-M (0019). The three areas
  in Sewer Zone 1 (0020) are among those four. Mariposa Pines (0022) adds
  one area. Yosemite West Maintenance District (0009) has its own boundary.
  Individual services and charges vary within 1-M.
- The [Tulare 2026 roll](https://services7.arcgis.com/iwxhJVOFEKDxO7gk/arcgis/rest/services/Tulare_2026_Roll_Year/FeatureServer)
  identifies County Service Area No. 1 as district 0217. Of its 525 entries,
  521 have matching polygons. Codes 124019, 153005 and 153054 have none.
  One entry has no code. The map uses those 521 polygons as an approximation.
  The El Rancho sewer charge applies only in that community.
- For Gateway of the Americas in Imperial County the map uses
  [DWR’s water service area](https://gis.water.ca.gov/arcgis/rest/services/Boundaries/i03_WaterDistricts/FeatureServer/0)
  (object 1555) as an approximation. The [county’s service area plan](https://publicworks.imperialcounty.org/wp-content/uploads/2021/04/Final-Draft-Gateway-CSA-SAP-Update.pdf)
  describes the district and its services east of Calexico.
- The Tahoe Regional Planning Agency boundary is clipped to California.
  A member-area approximation, including [Monterey One Water](https://www.montereyonewater.org/266/Service-Area),
  is identified as `approximate` with its omissions. A legislative district
  match does not establish where a particular fee applies.

## Caveat

Each agency is listed under every Assembly and Senate district its territory
reaches, even by a small part (for a special district, a part that holds a
2020 census block or is over 100 meters wide), so many appear under more than
one district and district totals overlap.

## Rebuild

```sh
lane-run -- python -I scripts/legislative.py fetch --geo ../geo/raw
nice -n 19 python -I scripts/legislative.py build --geo ../geo/raw --data-root ../mfa-data
python -IB tests/legislative_test.py
MFA_DATA_ROOT=../mfa-data node tests/districts.test.mjs
```

`fetch` downloads only missing inputs, about one request a second per host.
`build` needs shapely 2, pyshp and pyproj, takes several minutes and is
deterministic. With unchanged inputs it rewrites the same bytes.
`--report <file>` writes every exception it met (unmatched names, polygons
with no block inside) for review.
