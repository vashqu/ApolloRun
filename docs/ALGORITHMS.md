# Solar geometry and route search

## Implementation plan and contracts

1. Load one processed city at startup. Transform EPSG:4326 footprints and ways to its configured local metric CRS. Index them separately with Shapely STRtrees. Preserve OSM node identity at crossings.
2. Use pvlib's NREL SPA for azimuth, geometric solar elevation and local sunrise/sunset. Calculate in UTC, present in the city's IANA timezone. Keep separate geometry and solar caches indexed by UTC time and city. Use analytic swept footprints for projected shadows and length intersections for exposure.
3. Build a directed pedestrian graph, generating candidate loops with intermediate waypoints and connecting these with admissible paths. Screen by distance, quality and repeated edges. Evaluate the remaining candidates at pace-dependent edge arrival times. Rank the alternatives against configurable objectives and report relaxed constraints.
4. Serve viewport features, clipped shadows, a city manifest, planned routes and forecasts for selected street identifiers. Keep computation on backend workers. Bound concurrency, viewport size and candidate count. Test solar position, geometry, timezone, connectivity and objective behavior before benchmarking real Athens requests.

The ingestion adapter supplies geographic features, a city timezone, a metric CRS, the street coverage box, and the larger footprint extraction box. Geometry uses longitude/latitude order in public APIs. Edge identifiers address the underlying physical street piece independently of the traversal direction. Recorded OSM height does not certify a survey.

## Computational complexity

For B buildings and E street edges, startup costs approximately O((B+E) log(B+E)) for spatial indexes, in addition to projecting and retaining the input vertices. A shadow query looks up potential casters up-sun of the query, then sweeps just those footprints. Long low-sun shadows increase the search area; a map request is bounded by its viewport and a feature budget. For K candidate paths on a graph with V nodes, a conservative shortest-path bound is O(K (V+E) log V) per waypoint leg. Screening before exposure evaluation limits the number of full path intersections. Cache capacities bound retention across requests. GEOS intersection and union costs depend on vertex density and geometric overlap.

## Dependencies and solar reference

Python 3.13 was used for the development environment. Installed distributions are pinned in the backend requirements. pyproj uses PROJ, Shapely uses GEOS and pvlib evaluates solar geometry using NumPy. See [pvlib SPA](https://pvlib-python.readthedocs.io/en/stable/reference/generated/pvlib.solarposition.spa_python.html), [NREL solar position algorithm](https://midcdmz.nrel.gov/spa/), [Shapely](https://pypi.org/project/shapely/), [NetworkX](https://pypi.org/project/networkx/) and [FastAPI](https://pypi.org/project/fastapi/).

## Geometry and time

SPA supplies true-north azimuth clockwise and geometric elevation. For each metre of roof height the local displacement points opposite the solar azimuth and has magnitude cot(elevation). Project a 100 m WGS84 geodesic into the working CRS to account for grid convergence and local scale. The shadow includes the initial and translated footprints plus the quadrilateral traced by every exterior and interior boundary edge. Convex footprints use the equivalent hull of the two endpoint vertex sets. GEOS unions preserve recessed corners, fill occluded portions of courtyards and prevent double-counting overlapping shadow lengths.

The caster query expands the up-sun bounds by the maximum height, then rejects candidates using their individual displacement envelopes. An edge near the extract boundary receives unknown exposure if the potential caster search extends outside the buffer. Missing footprints inside the extract remain a source of error. At night sun and daytime shade both contribute zero. The API separately reports night distance. Five-minute UTC buckets use the preceding interval start. The largest time offset is just under five minutes. Narrowing APOLLORUN_SHADOW_SECONDS trades cache reuse for temporal resolution.

## Route objectives and arrival times

The graph preserves parallel directed arcs. For candidate generation a compiled sparse Dijkstra search applies walk filters, length, road class, parks and reuse penalties. Sixteen initial loop bearings and up to three radius adjustments connect intermediate junctions. Point-to-point search tries the direct path and offset detours. The planner discards duplicate paths, screens gain and target distance, and retains up to ten geometrically distinct candidates. Candidate generation is heuristic. It can miss a quieter or more shaded side street.

For each shortlisted path, arrival at edge i is departure plus cumulative distance in kilometres × pace × 60 seconds. Intersect each edge centerline with the predicted shade at that arrival bucket. Accumulate lengths, estimated durations and directed elevation changes. The shade objective penalizes exposed distance, the sun objective penalizes shaded distance and the balanced objective penalizes a departure from equal overall exposure. Ignore mode removes the solar term. Combine the normalized terms with distance error, repeated-edge fraction, quality and estimated gain. Return up to three route profiles, with an edge-set overlap threshold to discourage near duplicates. The distance tolerance starts at ±5%. Access, stairs and known-surface exclusions remain hard filters. Unknown surfaces can occur and must be interpreted as unknown.

One short edge can cross a bucket boundary while the runner traverses it. The current calculation uses that edge's entry time. Arrival timing assumes constant pace without stops. The solar position is evaluated at the dataset's reference point. Estimated centerline visibility may differ on opposite sidewalks.
