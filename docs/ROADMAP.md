# Expansion and remaining validation

| Area | Next acceptance check |
| --- | --- |
| Greater Athens | Tile the metropolitan extract, benchmark sparse and dense suburbs, increase the street radius and use a direction-dependent building buffer. Two verified extracts cover central and greater Athens. Outer metropolitan suburbs still require wider ingestion. |
| Shadows | Collect matched street-level timestamps, photographs and position uncertainty across seasons. Compare observed shade boundaries with predictions stratified by height source. Add roof shape and terrain occlusion as separate models. |
| Trees | Establish canopy footprint, height, phenology and reuse rights before adding a separate vegetation layer. |
| Terrain | Replace the smoothed GLO-30 surface-height proxy with a licensed local bare-earth elevation model and validate cumulative ascent against surveyed streets. |
| Routing | Compare alternative landmark/waypoint searches, local optimization and time-dependent shortest-path labels against an exhaustive small-graph baseline. Evaluate coverage and diversity for starts near network edges. |
| Delivery | Use vector tiles for larger urban regions, background snapshot swaps for multiworker deployments and load-tested cache budgets. |
| Field navigation | Test on physical Android and iOS devices with poor urban GPS, battery saver, power-policy wake-lock release, and foreground/background interruptions. |
| Garmin | Import the full exported course with a Garmin Connect account and follow it on a paired Forerunner 945. TCX course points are a possible separate export path for turn cues. |
