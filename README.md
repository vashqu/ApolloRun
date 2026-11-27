# ApolloRun

A mobile-first running planner for greater Athens. Select a starting point, distance, pace and departure time, then compare pedestrian routes by their predicted exposure to direct sunlight. The companion solar map projects building shadows, the recorder follows foreground GPS, and both planned and completed runs export as GPX 1.1.

The idea came from Rowan Cheung. ApolloRun takes its name from Apollo, the Greek god associated with the sun.

## Start the app

The repository includes metropolitan and central-pilot databases and a small offline context map. Compose uses metropolitan coverage by default. Core functions require no API key or registration.

```sh
docker compose up --build -d
```

On your computer, open [ApolloRun on port 8080](http://localhost:8080). This starts both the app and its API locally.

### Take a saved route on your phone

1. While your phone can reach your computer, open the production app through a trusted HTTPS address pointing to port 8080. A local HTTPS reverse proxy works. Opening the Mac’s plain HTTP address on the phone allows a preview, but GPS and service-worker installation require a secure context.
2. Add ApolloRun to the home screen, open it from its icon, then generate and save a route. Wait for the save confirmation.
3. Before leaving, switch on airplane mode and reopen the route from **Saved**. The app keeps the route and a simplified offline overview on the phone. Detailed buildings, new routes and fresh shadow calculations need the server.
4. Use **Run** to follow the route with foreground GPS. Keep the app visible and the screen unlocked while recording. To use a watch, export the course as GPX and import it into Garmin Connect. [Garmin instructions](docs/GARMIN.md)

### Development without Docker

Use Python 3.13 and Node 22.12+ or 24 LTS. Run these in separate terminals from the repository root.

```sh
python3.13 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements-dev.txt
.venv/bin/uvicorn backend.main:app --port 8000 --no-access-log
```

```sh
cd frontend
npm ci
npm run dev
```

For the installable production preview, replace the final command with `npm run build && npm run preview -- --port 4173`. Both Vite servers proxy /api to port 8000 by default. To develop against the running Compose stack, set `APOLLORUN_API_ORIGIN=http://127.0.0.1:8080` in `frontend/.env.local`. Remove that override when switching back to standalone Uvicorn. Interactive API documentation is at http://localhost:8000/docs. The larger production dataset used about 2.4 GiB for the API in local testing. Allow additional memory for startup, caches and concurrent requests.

## Use

- **Explore** changes the solar date/time, animates the sun timeline and inspects building heights. Drag, zoom, toggle the layers or switch to pitched extrusions.
- **Plan** makes a round trip or connects two selected points. The planner starts at Syntagma Square and uses 09:00 Athens time. Compare the returned alternatives, inspect the route profile, save a course or export it to Garmin. Height and terrain inputs are estimates.
- **Run** records accepted GPS fixes on the device. Pause or finish explicitly. A background transition pauses the session when the browser delivers the event. Recovery resumes from the last committed checkpoint. Live street forecasts are opt-in and use the identifier of the matched planned street.
- **Saved** retains complete course geometry and previous activities in IndexedDB. GPX export works offline after the production shell has been cached. Removing site data also removes local activities.

## Credits

- **Streets, parks, place names and building footprints** come from © OpenStreetMap contributors, via Geofabrik’s Greece extract. The shipped vector databases and offline overviews are available under ODbL 1.0. [OpenStreetMap copyright](https://www.openstreetmap.org/copyright) · [Geofabrik Greece](https://download.geofabrik.de/europe/greece.html) · [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/)
- **Additional footprints and building heights** come from EUBUCCO v0.2, Attica (EL30), including Microsoft-sourced footprints. [EUBUCCO data and licensing](https://docs.eubucco.com/v0.2/license/)
- **Route elevations** are derived from Copernicus WorldDEM-30 © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018, provided under COPERNICUS by the European Union and ESA. All rights reserved. [Full attribution and redistribution notice](docs/DATA_SOURCES.md#redistribution-and-offline-use)
- **Solar positions** are calculated locally using pvlib Python’s implementation of the Solar Position Algorithm by Ibrahim Reda and Afshin Andreas. **MapLibre GL JS** renders the map. ApolloRun serves its own map, shadow and routing API from the bundled data. [pvlib solar position](https://pvlib-python.readthedocs.io/en/stable/reference/generated/pvlib.solarposition.spa_python.html) · [MapLibre GL JS](https://maplibre.org/maplibre-gl-js/docs/)

## Data and limits

The metropolitan street rectangle spans about 23 × 28 km and includes Piraeus, central Athens and Marousi. The central pilot spans approximately 6.2 × 5.8 km. To use the smaller database in Compose, set `APOLLORUN_REGION=athens`. Local development defaults to the pilot. Set `APOLLORUN_DATA=data/greater-athens.json.gz` before starting Uvicorn for the larger extract. The building extract includes an extra buffer. The flat-terrain sun model estimates line of sight to the solar disc. Actual ground temperature, irradiance, clouds, terrain occlusion and trees require additional inputs. The optimizer searches a bounded family of connected waypoint paths and can relax the target distance or elevation limit. Check reported relaxations and mapped access before running.

## Verification

```sh
.venv/bin/pytest -q backend/tests
.venv/bin/ruff check backend
.venv/bin/mypy --config-file backend/mypy.ini backend
cd frontend
npm run lint
npm run typecheck
npm test
npm run build
```

For GPX schema validation, point GPX_SCHEMA at the official Topografix GPX 1.1 XSD and ensure xmllint is on PATH. Start the API and production preview, install the Chromium build with `npx playwright install chromium`, then run `npm run e2e`. Override APOLLORUN_URL for another origin. Browser tests store data in isolated browser profiles.

## Engineering notes

- [Architecture, milestones and API contracts](docs/ARCHITECTURE.md)
- [Geospatial sources, licensing and dataset updates](docs/DATA_SOURCES.md)
- [Geometry and search algorithms](docs/ALGORITHMS.md)
- [Validation results and benchmarks](docs/VALIDATION.md)
- [Garmin import and device checks](docs/GARMIN.md)
- [Geographic expansion and remaining work](docs/ROADMAP.md)
