# Validation report

Measurements were taken on 27 November 2026 on an Apple Silicon development machine. The production test used the Docker Compose deployment on loopback, Chromium 159 and the shipped greater Athens extract. The pilot was also tested with a native Python 3.13 server. Timing samples below characterize this machine and dataset.

## Scientific and geometric checks

- The published NREL SPA example at 39.742476° N, 105.1786° W, 17 October 2003 at 12:30:30 UTC−07 yielded azimuth 194.340277° and geometric elevation 39.872052°. Differences from the reference values used by the tests were 0.000037° and 0.000002°. [Solar Position Algorithm](https://midcdmz.nrel.gov/spa/)
- Synthetic tests covered 45° solar elevation, cardinal displacements, low sun, overlapping casters, a concave L-footprint, courtyard holes and a building outside the displayed area. A known street intersection produced 15% shade. Nighttime and missing up-sun coverage have distinct states.
- A second geometric check used real Syntagma footprints. It backtraced a separate ground-to-sun ray for each of 150 deterministically sampled points, limiting the ray length by each potential occluder's roof height. All 150 visibility classifications agreed with the polygon union. This checks implementation consistency using the same source buildings. Surveyed street-level shade accuracy remains unmeasured.
- Tests exercised the Athens spring clock gap, both offsets of the autumn repeated hour, 46/50 half-hour samples on transition dates, solar events and cumulative edge arrival times. The interface offers both instances of a repeated local time.

## Running results

All results in the following table depart from Syntagma Square at 09:00 local time on 21 June 2026, at 6:00 min/km. Weights were sunlight 3, distance 3, elevation 1 and quality 1. Each call produced three distinct alternatives. Values refer to the first-ranked course in each response.

| Request | Distance | Error | Direct sun | Shade | Repeated distance | API round trip |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 5 km, maximize shade | 5,021 m | +0.4% | 27.1% | 72.9% | 0.0% | 2.96 s |
| 5 km, maximize sunlight | 4,935 m | −1.3% | 73.1% | 26.9% | 0.0% | 1.90 s |
| 10 km, maximize shade | 10,171 m | +1.7% | 38.0% | 62.0% | 0.6% | 4.78 s |
| 15 km, maximize shade | 15,275 m | +1.8% | 46.2% | 53.8% | 0.5% | 4.94 s |

Changing the 5 km objective selected different street sequences and changed predicted direct-sun exposure by 46.0 percentage points. All four courses closed at their starting junction, with adjacent segment endpoints matching. The sequence above shares the server's caches. It is a regression scenario rather than a random sample of all possible starts.

Piraeus (23.6460, 37.9430) produced a 4,952 m loop for a 5 km request. Marousi (23.8064, 38.0562) produced a 10,257 m loop for 10 km. A 2 km Syntagma-to-Monastiraki request returned a connected 2,122 m alternative and explicitly reported the distance relaxation.

## Delivery measurements

For bbox 23.7288,37.9715,23.7408,37.9795, the metro API returned 1,217,526 uncompressed map bytes in 0.134 s. The first June shadow request took 0.435 s for 151,730 bytes. Repeating it took 0.120 s. The four routing responses ranged from approximately 213 to 552 kB uncompressed. One idle memory sample showed 2.37 GiB in the metropolitan API container and 7.5 MiB in nginx. Peak startup memory was not measured.

| Fresh Chromium profile | First contentful paint | First updated map frame | First updated shadow frame | Map / shadow transfer payload |
| --- | ---: | ---: | ---: | ---: |
| 1360 × 820 desktop | 112 ms | 1,469 ms | 1,987 ms | 360,415 / 67,430 bytes |
| 393 × 852 phone-sized viewport | 144 ms | 840 ms | 1,056 ms | 84,784 / 10,816 bytes |

Browser marks record the first render after the server geometry has been processed by MapLibre. Measurements used the local connection and a software WebGL implementation with shared server caches. Mobile viewport emulation does not measure performance on a physical phone or cellular service.

Reproduce the API measurements using `python scripts/benchmark.py --base http://127.0.0.1:8080/api`. From frontend run `node scripts/measure-browser.mjs` for the browser measurements.

## Automated checks and milestone verification

| Milestone | Checks |
| --- | --- |
| Foundation | Verify real Athens geometry validity, topology, unique edge IDs, heights, access barriers, directional rules and DEM coverage. Build the full metro snapshot from separate north/south elevation tiles. |
| Solar map | Verify reference solar angles, nonconvex projections, union lengths, overnight behavior, clock transitions, viewport controls, shadow visibility and animation. |
| Route generation | Test arrival-dependent scoring, route continuity, distance tolerance, direction constraints, surface filters and different real routes under opposite solar objectives. Inspect warnings for relaxed constraints. |
| GPX | Export full ordered geometries, verify coordinate order and computed length, XML escaping, reliable elevation handling, activity timestamps and track breaks. Validate both export classes against the official GPX 1.1 XSD with xmllint. |
| PWA and navigation | Exercise the production service worker and manifest, offline reload and saved course export. Emulate GPS and wake-lock lifecycle. Record, pause, reload, resume, finish, reopen and export a segmented activity. |
| Expansion and performance | Run the packaged service over greater Athens, request routes outside the pilot, measure response sizes, CPU-bound request latency, memory and browser frame readiness. |

The final suites comprise 29 Pytest checks, 9 Vitest checks (including GPX XSD validation) and 3 Chromium workflows. Backend Ruff and mypy, frontend ESLint and TypeScript, and production image builds are also included in verification. In browser automation the offline test waits for the route-specific IndexedDB commit acknowledgement before reloading.

## Outstanding field checks

Physical iOS and Android installation, real power-management behavior, urban GPS multipath, sunrise shadow-boundary surveys and transfer to a paired Forerunner 945 are outstanding. A Garmin Connect account and watch were unavailable. The DSM includes rooftops and vegetation, so cumulative ascent can be biased. Many urban heights are derived, and an unmapped footprint can make a street appear sunnier than it is. The model predicts direct solar visibility on level ground and omits trees, weather and terrain shadows.

## Interface captures

These screenshots were taken from the running production image after the ApolloRun redesign. The desktop shows the measured 5 km shade course. The mobile view shows the planner at Syntagma. [Desktop route analysis](validation/desktop-route.jpg) · [Mobile planner](validation/mobile-planner.jpg)
