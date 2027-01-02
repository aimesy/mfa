# MFAMap

The public [Oakland calculator](https://mfamap.amyc.us/) looks up points against Oakland's [Impact Fee Zones](https://gismaps.oaklandca.gov/server/rest/services/Planning_and_Zoning_Controls/FeatureServer/21). The browser checks a selected point against the [public parcel service](https://services.arcgis.com/9tC74aDHuml0x5Yz/ArcGIS/rest/services/Oakland_Parcels_Public/FeatureServer/0). Geographic data is approximate. Read [BASIS.md](./BASIS.md) for assumptions, sources, boundary checks and exclusions.

## Build and test

Use Node 22 in this directory. The Worker filename and static asset directory must both be new. Use an isolated output location, never the repository root.

```sh
node --test zoning.test.cjs worker.test.mjs ui.test.cjs district-overlay.test.mjs fallbrook-history.test.mjs water-service-snapshots.test.mjs
node build.mjs /tmp/mfamap-worker.mjs /tmp/mfamap-static-water
node --check /tmp/mfamap-worker.mjs
```

The generated ES module and exact reviewed water geometry assets belong to the same version of the existing Cloudflare Worker `mfamap-preview` with compatibility date 2026-12-22. The module requires only the version-local Workers Static Assets binding named `ASSETS` (no paid plan, extra domain, external storage or proxy). The generated `mfamap-worker.mjs.assets.json` inventory is **not** a public asset. Copy only the module, an exact Wrangler configuration and the generated geometry directory into a fresh isolated upload directory. Confirm that the asset directory contains exactly the listed regular files and no unrelated modules or assets. Configure:

```toml
[assets]
directory = "./static-water"
binding = "ASSETS"
run_worker_first = true
html_handling = "none"
not_found_handling = "none"
```

The Worker validates method and exact digest-addressed public path before fetching the version-bound private backing path. Direct backing URLs are not served. It retains the same public SHA ETags, security and cache headers; binding errors fail closed, and incomplete response bodies must not complete. The browser still verifies all exact GeoJSON bytes before display. The build emits only exact original water geometry bytes, not simplified or normalized geometry. Keep within Free static asset file/count and Worker bundle limits. Stage a version before activating it. Check the current production version and hostname binding have not changed; verify the staged module, version-local asset configuration and exact generated inventory before activation. After release verify the build id returned by `/health` and the SHA-256 of the active module against the build output. Check a new parcel selection, the three zone fees, a boundary, the map with no parcel response, both map modes, district source failure/retry, and the shared themes on desktop and mobile. The UI regression harness exercises the actual entrypoint with controlled map, parcel and district responses; it makes no network requests. To roll back, activate the preceding known-good Worker version.

The build embeds the public HTML, stylesheet, JavaScript, fee-zone geometry, reviewed district and historical geometry, source intersections, snapshot verifiers and health response; only the reviewed water geometry bodies live in the version-bound asset directory. It never reads the private pilot, assessments, parcel files or email. Parcel queries go directly to the city's service. OpenFreeMap serves vector tiles. Shared theme and issue-report controls use the same hosted assets as the main MFA viewer.

The source geometry was queried with `where=1=1`, `orderByFields=OBJECTID ASC`, `outFields=OBJECTID,ID,NAME`, `outSR=4326`, `returnGeometry=true` and `f=geojson`. The browser and build both check the SHA-256 of the original response. Review any revised boundaries before updating either digest.

## District mode

The separate Rainbow jurisdiction view does not identify water/sewer service or calculate district fees. The reviewed source and overlap table must both match pinned bytes before the outline is displayed. Switching back clears the district outline and any previous Oakland selection; changing views cancels pending parcel queries. A district data failure offers Retry, and a map failure continues to show the verified source panel or coordinate-only Oakland resolver.

### Separate dated MWDOC regional retail source snapshots

The two `retail-mwdoc-...-oid...` raw files and `retail-water-snapshots.mjs` / `retail-water-place-overlaps.json` are a distinct source kind (`regional_published_retail_water_service_area`), not DDW Verified or a legal/current service/fee boundary. MWDOC layer last-data-edit December 8, 2022, exact OID38 (Moulton Niguel) and OID34 (Santa Margarita). The DDW registry and all its existing objects remain separate. No shared category merged, invalid source records withheld. Both source classes use exact version-bound static assets and independent browser verification; health lists retail and DDW digests separately. No parcel lookup or fee inference in either mode.

## Reviewed city point estimates

The shared city estimator checks approximate full unsimplified 2026 TIGER place geometries for Chico (0613014), Petaluma (0656784), Brentwood (0608142), Dixon (0619402), Brawley (0608058) and Agoura Hills (0600394), with a conservative 50m boundary uncertainty buffer. The build pins each source-backed scenario JSON file and exact geometry bytes through city-estimates-lock.json; the application bundle is integrity-bound. No parcel identity, entitlement, actual assessment, payment or full project cost is asserted. The user must acknowledge the exact scenario eligibility; date and units are guarded and unsupported points/dates yield no estimate. Current reviewed FY26-27 scope: Chico eight net-new detached-single-family municipal components ($19,874.50/DU), Petaluma three new detached-single-family components ($29,101/DU). Additional reviewed subsets: Brentwood four components ($30,073/DU; July 2026–June 2027), Dixon five ($36,344.61/DU; April 18 2026–Jan 2 2027), Brawley eight ($3,962.64/DU; December 22 2026–Jan 2 2027), Agoura Hills one ($8,772/DU; July 2026–Jan 2 2027). Later dates are not inferred; the last reviewed date is the historical default when current date exceeds the reviewed window. Fresno adds four selected citywide fees ($7,564.77 per dwelling, excluding conditional Quimby). San Diego adds one-dwelling size-specific park/library/mobility fees: 30 contiguous finite whole-square-foot bands 1,001–2,500, two ambiguous endpoint rows held, no fire alternatives or complete fee estimate; source FY26–27 and exact date conditions. Official page links, exact printed rows, per-unit amounts and exclusions appear with each estimate. See the scenario artifacts for exact source identifiers, printed rate rows, authorities, raw hashes and worked examples. No private Oakland ledger is embedded. The map-mode search preserves the active view until explicitly changed.

Run `node --test *.test.*` for the full local suite, including exact inside/outside/edge and eligibility cases.

## California geographic context
The default statewide view is a geographic context lookup, not a statewide fee calculator. 2026 Census TIGER/Line place and county boundaries include 483 incorporated places and 58 counties. Geometry asset index pins exact source ZIP/component hashes, all 58 county partitions, and source-backed schedule-name matches (480 city/town matches, 57 county matches). A 25m review buffer withholds uncertain boundary determinations; no implied buildability, legal annexation, fee applicability, parcel identity or service. Unmatched city/county names are unknown. Initial map does not pull all geometry: only candidate county envelope partitions are fetched on a point lookup and individually checked by exact SHA and size. Known Oakland and registry city points can switch directly to their reviewed estimate panel. Other places link the matching MFA schedule(s), if any. No private actual-assessment ledger and no inferred cost. Source ZIPs and research files are excluded from public static asset bytes.

### Regenerate pinned context assets (not tracked in Git)
Use Python 3.12 with pyshp==3.1.6, shapely==2.2.0, pyproj==3.8.0 (PROJ 9.8.1). Supply pinned MFA-data commit 71c76b4d5601417c626532824e575324f15b28fe, with manifest SHA 55fd6c8d04763fdff1d45c906d4635bf403069a891963a0ca3e7ce0b52c676c0 and schedule CSV SHA b1120c52294245b47f95c63ce5bf174d686ed85c7ed55ede467a054c5f7910ad, and the two exact public TIGER 2026 ZIPs from the source URLs in municipal-context-lock.json.

    python generate-municipal-context.py --data-root /path/to/pinned-data --tiger-dir /path/to/tiger-zips
    node --test *.test.*
    node build.mjs /tmp/map-worker.mjs /tmp/map-verified-static

The generator checks both ZIP hashes and every used member, uses exact reviewed schedule aliases, requires a new output directory, and compares all 58 independently derived partition hashes and sizes plus whole index bytes against the tracked 35KB lock. The Worker build separately requires the same lock and all checked partitions before packaging. Do not overwrite the lock to accept unreviewed changes. The generated municipal-assets directory is intentionally excluded from Git, and only verified assets, not source ZIPs or derived research files, are uploaded in the isolated version-bound static asset folder.

## Ventura live observed permit fee entries
The separate Ventura mode queries the public CityShift searchpublic/MapServer/16, EnerGovEnt/MapServer/0 and EnerGovEnt/MapServer/2 directly from the browser, only on a selected point or explicit APN. Exact unique public APN and permit joins, bounded response and row counts, fixed service paths, conflict/transfer-limit failures, no credentials/referrer and no rehosted snapshots. The table shows observed permit fee name and amount, source fee ID link, permit number/type and the available permit issue date; no fee assessment or payment date is inferred. It may contain non-development charges, is incomplete and cannot establish total assessed or paid on a parcel. Do not sum rows into a parcel total. Source failures and missing records are unknown, not zero. No owner/occupant, address, or parcel geometry redistribution. See the city's public GIS terms via the interface. Tests use synthetic permit/APN fixtures only; real source verification remains private.

Selected geographic context outlines only the independently verified city and/or county returned by the current point query. The city line is omitted on boundary ambiguity; a county line appears only for independently resolved county context. Changing modes, clearing coordinates or failed source checks removes previous outlines. Zoom to selected boundary is an explicit action; no automatic fit to each returned shape. Lines are geographic context, not parcel, zoning, service or legal boundaries.

## Fresno and San Diego public parcel context
The same citywide rate modes now provide optional live exact public parcel context from the official city GIS, not a fee assessment. One point query and exact full APN requery must agree, with strict interior geometry and bounded unique returns. Full mapped parcel must have exactly one matching city coverage response using the reviewed spatial predicate and matching jurisdiction attributes. Whole-parcel zoning is shown only on an independently validated single covering zone with no edge contact or proximity, otherwise intersecting zone context or unknown. No owner/address fields, no bulk queries, no rehosted parcel bytes, no historical zoning claims, no fire alternative inference. Sources and current retrieval date are visible. A point-only citywide fee example may still be calculated when the parcel lookup fails; it is not a parcel-specific assessment. APN selection maps the exact returned geometry and supports the same separately affirmed citywide scenario only after whole-city confirmation.

## Conditional San Diego Fire DIF comparison
The exact current FY27 schedule's two mutually exclusive Fire DIF alternatives are shown alongside—but never included in—the existing verified three-component partial subtotal. All thirty finite size bands and printed amounts are independently pinned and matched to the reviewed schedule. The linked City APN worksheet is the user's verification source; the app embeds no worksheet content or APN classifications and never chooses a Fire DIF class, even with exact parcel geometry. Unknown date, size, location or applicability withholds all rates. Conditional four-component subtotal is not actual assessment or full cost.

## Source-reviewed citywide fee bridge
Six additional citywide selected nonutility/component examples are generated from the exact independently source-reviewed bridge fixture and the existing pinned statewide county partitions. No new external geometry assets or complete-cost claims. Escalon (8, $24,392), Monterey Park (7, $9,217), Nevada City (5, $5,770.04), Oroville (5, $8,136), Richmond (1, $1,968), and Santa Clarita (1, $760). All 27 exact rate row identities, source document hashes, physical PDF pages and printed rows are preserved. Each included detached dwelling must independently meet the stated project eligibility. Fiscal review windows remain as stated, with Richmond held after its Jan 2 source observation because a traffic fee study was pending. The same 50m approximate-city boundary guard applies to each geometry.

Three more source-reviewed subsets: Cupertino TIF ($6,797, Council adoption confirmation linked), Citrus Heights multimodal impact fee ($2,934, issuer and finance listings linked), and Manteca two selected components ($11,038, separate explicit low/very-low density eligibility affirmation required). Citrus Heights and Manteca are held after Jan 2 source observation, not asserted to expire legally. Menifee maximum-only schedule is held rather than represented as a payable estimate.

Five more selected nonutility citywide subsets from sixteen independently verified live-parent source rows: Chowchilla (7, $12,232), Soledad (4, $23,448 combined public safety, dependent administration excluded), Emeryville (2, $8,311), Dublin (1, $339 City-imposed only, no county fee), Half Moon Bay (2, $9,111). Chowchilla and Soledad use Jan 2 as evidence-review lower boundary, not a legal effective start. Source page and printed-row links retained; Emeryville Council minutes and Dublin imposing-agency City listing linked. No new external geometry assets or full-cost claim.
