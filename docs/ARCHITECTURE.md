# ApolloRun architecture and implementation plan

The workspace began empty. The deployment unit is an HTTPS-compatible web server serving the Vite build and proxying /api to a FastAPI process with a local versioned geospatial extract. This keeps the browser and API on one origin. Python geospatial wheels and the local spatial cache require a native server. The static Worker hosting workflow alone cannot serve this application.

## Sequence and validation gates

1. Verify registry compatibility, OSM distribution terms and actual Athens download availability. Build a reproducible pilot extract. Deliver projected building outlines, height provenance, parks and the routable street graph. Test record counts, access filtering, geometry validity and viewport responses.
2. Use validated solar ephemerides and metric swept polygons, including footprints outside the viewport. Test concavities, overlap, cardinal directions and time boundaries.
3. Generate bounded candidate circuits on the graph. Score ordered traversals at pace-derived arrival times. Return distinct alternatives and measured route statistics. Validate connectivity, distance error and preference sensitivity in Athens.
4. Serialize full route geometry into GPX 1.1, persist snapshots in IndexedDB, validate schema and coordinate order.
5. Track foreground GPS locally. Preserve recording segments across pauses, recover interrupted sessions and cache the application shell. Exercise desktop and emulated mobile browsers, including an offline revisit.
6. Measure the API and browser, report pilot limitations and provide an operator path to expand the extract. Document field checks requiring hardware.

## Boundaries and contracts

Geographic coordinates on the wire are [longitude, latitude] in EPSG:4326. Geometry engines operate in the dataset's projected metre CRS. A city record declares its bounds, center and IANA time zone. Every building has height in metres and an evidence class. Route stats carry null for unavailable terrain. A map request and a shadow request may be cancelled independently. IndexedDB holds routes, preferences, active sessions and completed activities on the device. No account or tracking-history API is required.

- GET /api/city supplies coverage and provenance.
- GET /api/map?bbox=w,s,e,n supplies viewport features in GeoJSON collections.
- GET /api/shadows?bbox=w,s,e,n&at=... supplies shadow polygons and solar state.
- POST /api/routes accepts start, optional destination, distance, pace, departure, terrain and access preferences, and dimensionless objective weights. Returns ordered alternatives with full lines, traversals, statistics and warnings.
- GET /api/exposure accepts a planned edge identifier and timestamp for a live prediction.

A naive city-wide per-edge/per-building intersection is quadratic in the two collections. Preprocessing and spatial indexes reduce the candidate set to nearby geometry. Solar buckets share calculations between segments. Bounded route candidates, viewport limits and precomputed map context keep expensive work on the server. Large, dense polygons, low sun angles and repeated requests remain the main scaling risks. Start with one local data cache and one API worker, then benchmark before introducing a database.

## Toolchain choices

The npm registry and peer constraints were checked before installation. The lockfile records React 19, Vite 8, MapLibre GL JS 6, Tailwind 4 and vite-plugin-pwa 2. TypeScript 6 is the compatible version for the chosen ESLint plugin. Vite bundles MapLibre's dedicated module worker locally. Label glyphs use on-device fonts. React, Vite, Tailwind, Workbox and the PWA plugin use permissive licenses. MapLibre GL JS is BSD-3-Clause, TypeScript and Playwright are Apache-2.0, Lucide is ISC, and bundled fonts carry the SIL Open Font License. [Vite](https://vite.dev/guide/) · [MapLibre installation](https://maplibre.org/maplibre-gl-js/docs/) · [Tailwind with Vite](https://tailwindcss.com/docs/installation/using-vite)

GeoPandas and OSMnx are available in the ingestion requirements. The actual extractor uses pyosmium for streaming area assembly, PyProj for metric transforms and a custom node-ID split to preserve pedestrian direction and barrier rules. The router uses a NetworkX MultiDiGraph and a SciPy sparse matrix for compiled shortest-path searches. The running service omits the heavier ingestion dependencies. A versioned JSON/gzip snapshot and spatial indexes support the pilot and the metropolitan service. Docker serves the SPA and API at one origin. HTTPS termination is supplied by the operator.

User-selected starting points are submitted when requesting a route. Live follow mode keeps viewport movements out of map requests. Forecasts using the runner's current matched edge require an explicit switch in navigation settings. Web and API access logs are disabled in Compose. Data handling by an operator's external reverse proxy is outside the app's control.

## Distribution and execution

Compose serves the verified metropolitan database by default. A lighter pilot is available for low-memory development. The main process admits two concurrent map jobs by default and reserves a separate bounded worker slot for routing. Submitting a course while the viewport loads does not compete for those map slots. The context overview is a locally produced generalization and detailed feature collections are bounded by viewport budgets. Responses use gzip where supported. Wide shadow views preserve the solar state and ask the user to zoom for polygons.

Core backend wheel metadata was inspected. FastAPI, Pydantic and pyproj are MIT. pvlib, Shapely, pandas and NetworkX are BSD-3-Clause. NumPy, SciPy and their bundled numerical libraries provide component-specific notices. Pyosmium is BSD-2-Clause and PyArrow is Apache-2.0. Deployment retains installed wheel license metadata. Vite emits bundled browser library notices in `third-party-licenses.txt`. The application uses pvlib's NumPy implementation of SPA.

The Apollo portrait is an original graphic developed from the supplied visual reference and adapted for the app header, touch icon and maskable PWA icon. Browser storage retains its initial database identifier so upgrading the branding preserves activities.

Generated alternatives retain the planning settings with their geometry so reopening a saved course restores its date, pace and start point. A route-specific save acknowledgement follows the IndexedDB transaction commit. Planned GPX omits unverified elevation values, including older snapshots without an explicit trust flag.
