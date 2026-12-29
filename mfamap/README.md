# MFAMap

The public [Oakland calculator](https://mfamap.amyc.us/) looks up points against Oakland's [Impact Fee Zones](https://gismaps.oaklandca.gov/server/rest/services/Planning_and_Zoning_Controls/FeatureServer/21). The browser checks a selected point against the [public parcel service](https://services.arcgis.com/9tC74aDHuml0x5Yz/ArcGIS/rest/services/Oakland_Parcels_Public/FeatureServer/0). Geographic data is approximate. Read [BASIS.md](./BASIS.md) for assumptions, sources, boundary checks and exclusions.

## Build and test

Use Node 22 in this directory. The output filename must be new.

```sh
node --test zoning.test.cjs worker.test.mjs ui.test.cjs district-overlay.test.mjs
node build.mjs /tmp/mfamap-worker.mjs
node --check /tmp/mfamap-worker.mjs
```

The generated file is a single ES module for the existing Cloudflare Worker `mfamap-preview` with compatibility date 2026-12-22. It needs no bindings. Stage a version before activating it. Check the current production version and hostname binding have not changed. After release verify the build id returned by `/health` and the SHA-256 of the active module against the build output. Check a new parcel selection, the three zone fees, a boundary, the map with no parcel response, both map modes, district source failure/retry, and the shared themes on desktop and mobile. The UI regression harness exercises the actual entrypoint with controlled map, parcel and district responses; it makes no network requests. To roll back, activate the preceding known-good Worker version.

The build packages the public HTML, stylesheet, JavaScript, fee-zone geometry, reviewed district geometry and source intersections, and health response. It never reads the private pilot, assessments, parcel files or email. Parcel queries go directly to the city's service. OpenFreeMap serves vector tiles. Shared theme and issue-report controls use the same hosted assets as the main MFA viewer.

The source geometry was queried with `where=1=1`, `orderByFields=OBJECTID ASC`, `outFields=OBJECTID,ID,NAME`, `outSR=4326`, `returnGeometry=true` and `f=geojson`. The browser and build both check the SHA-256 of the original response. Review any revised boundaries before updating either digest.

## District mode

The separate Rainbow jurisdiction view does not identify water/sewer service or calculate district fees. The reviewed source and overlap table must both match pinned bytes before the outline is displayed. Switching back clears the district outline and any previous Oakland selection; changing views cancels pending parcel queries. A district data failure offers Retry, and a map failure continues to show the verified source panel or coordinate-only Oakland resolver.
