# Geospatial sources and reproduction

## Shipped geographic coverage

| Snapshot | Street bounds (west, south, east, north) | Buildings | Street pieces | Mapped park/garden features | Recorded / derived / assumed heights |
| --- | --- | ---: | ---: | ---: | --- |
| Greater Athens, Compose default | 23.600, 37.850, 23.860, 38.100 | 476,799 | 188,592 | 3,492 | 2,709 / 423,459 / 50,631 |
| Central Athens, development default | 23.695, 37.946, 23.766, 37.998 | 83,312 | 28,878 | 722 | 1,747 / 80,457 / 1,108 |

Greater Athens includes Piraeus and Marousi. Its rectangular extent intersects the coastline and stops short of some outer suburbs. Bounds and height counts do not imply complete mapping. Both snapshots have elevation samples for every included street piece. The national OSM input SHA-256 was `0ebf518396b2a5ce46d04b503933079d659e94a928f068a0fc322e4c3a616456`. Each processed file holds the hashes of its own clipped PBF, EUBUCCO partition and elevation tiles.

## Central Athens pilot

The checked-in snapshot covers a 6.2 × 5.8 km street rectangle around central Athens. Limits, center, timezone, metric CRS and fallback values are in `data/athens-config.json`. Footprints are acquired roughly 260–280 m beyond the street bounds on each side. In winter or close to sunrise or sunset, shadows can originate farther away. The geographic boundary describes where sources were queried. It cannot certify the presence of every building, path or tree.

### Download evaluation (27 November 2026)

| Source | Verified availability and resolution | Selection and reuse |
| --- | --- | --- |
| OpenStreetMap via Geofabrik | Downloaded the national Greece PBF with replication timestamp 2026-11-26 21:21:01 UTC. Vector ways and relations retain OSM node identity, per-vertex geometry and tags. There is no fixed ground resolution or guaranteed completeness. | Street topology, footprints, park/garden polygons and place labels. © OpenStreetMap contributors, ODbL 1.0. [Geofabrik Greece](https://download.geofabrik.de/europe/greece.html) · [OSM copyright](https://www.openstreetmap.org/copyright) |
| EUBUCCO v0.2 | Downloaded the anonymous Attica GeoParquet partition, EL30, 128,453,626 bytes and 882,358 regional records. WKB footprints use EPSG:3035. Height comes from multiple source families, including prediction. Geometry detail varies by input. | Matches enrich missing OSM heights. Disjoint Microsoft footprints fill some gaps. EUBUCCO licenses this region under ODbL 1.0. Its OSM source IDs in this release are sequential indices and cannot serve as OSM IDs. [Partition](https://s3.eubucco.com/eubucco/v0.2/buildings/parquet/nuts_id=EL30/EL30.parquet) · [Schema and source fields](https://docs.eubucco.com/latest/data-format/schema/) · [License](https://docs.eubucco.com/v0.2/license/) |
| Copernicus GLO-30 | Downloaded the public N37 E023 Cloud Optimized GeoTIFF anonymously. The southern tile is 3600 × 3600 cells on a one-arcsecond grid. In Athens this is roughly 24 × 31 m per cell. This digital surface model includes vegetation and building surfaces. | Estimate route elevation, with a median filter and interpolation. A street survey or bare-earth DTM would improve this. No DEM elevations are used in the shadow projection. [Public registry](https://registry.opendata.aws/copernicus-dem/) · [License](https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Data/DEM/resources/license/License-COPDEM-30.pdf) |
| City of Athens and Attica | City publishes a municipal open-data catalogue and a geospatial/planning viewer. The planning site identifies Greek CC BY 3.0 terms. Catalog and viewer access alone do not establish pedestrian routing topology, current individual roof heights or suburb-wide coverage. Layer-specific resolution and download rights need examination. | No municipal layer was merged. [City catalogue](https://opendata.cityofathens.gr/) · [Planning and terms](https://domisi.cityofathens.gr/) |
| Athens GIS Repository | Has a CC BY 4.0 catalogue of municipal and regional data, with downloads for each layer. Building height (2021) is a raster, with street trees, tree-cover density, parks and transport layers also listed. The repository reports sources and geographic scope per layer. Its raster cannot directly identify individual building measurements. | Evaluated for a future independent validation study. A matched/date-aligned footprint and raster accuracy assessment remains outstanding. [Layer inventory, access and citation](https://athensgis.gr/about) |
| OSM vegetation | Parks and gardens can be polygons, whereas individual trees may be points with optional species and height. Mapping density varies independently of real vegetation density. | Public park fraction measures intersection with mapped green-area polygons; ownership, access hours and tree shade require additional data. The current shadow engine models buildings. [OSM mapping documentation](https://wiki.openstreetmap.org/wiki/Tag:natural%3Dtree) |

## Updating an extract

Run from the repository root with Python 3.13 and the backend data requirements. Both shipped local snapshots can be served immediately. The commands below fetch the sources only for a rebuild.

```sh
python -m pip install -r backend/requirements-data.txt
python -m backend.data --download --overview frontend/public/athens-context.geojson
```

The downloader caches by source URL in `.cache/apollorun`. Add `--refresh` to fetch updated inputs. Current Geofabrik links move. The processed snapshot records input SHA-256 digests and replication time so an operator can identify the exact original inputs. Retain the raw files for a byte-identical source replay. To run entirely from retained files:

```sh
python -m backend.data --config data/athens-config.json \
  --pbf /path/to/greece.osm.pbf --eubucco /path/to/EL30.parquet \
  --dem /path/to/athens.tif --output data/athens.json.gz \
  --overview frontend/public/athens-context.geojson
```

A local PBF may be a pre-extracted, reference-complete metro PBF. Include the footprint buffer and complete multipolygon members. Country ingestion streams the source on the server, assembles multipolygons and stores a node-location index in memory. For a larger country, pre-extract a metro region using osmium-tool. The gzip database is published by atomic rename after the complete build. Reload the API process to activate the new snapshot. A service-mounted data directory lets operators replace it without rebuilding the image. The static overview is a separate deployable file and must be refreshed when switching areas.

To add another city, supply its JSON config and source URLs or paths. Choose a metric projection valid for that region and a valid IANA timezone. EUBUCCO enrichment accepts its v0.2 European schema. The optional DEM accepts a georeferenced raster with metre elevations, and the operator must declare the source in `dem_name`. Pass additional aligned DEM tiles with `--dem-extra` or configure `dem_extra_urls`. The importer mosaics a bounded window in the source raster CRS before sampling. Omitting the respective optional source removes its contribution. Check the new region's walk permissions, licenses and fallback values before distribution.

## Geometry and uncertainty

- Repaired polygons retain holes. Each OSM feature uses its way or relation identifier. Repaired non-area components are discarded. A missing footprint has no measurable shadow in the model.
- Building heights follow OSM numeric height (metres or explicitly tagged feet), building levels × configurable 3.1 m, EUBUCCO enrichment where available, then a configurable 10 m regional assumption. Explicit heights are **recorded**. Their measurements have no independently verified survey status. Calculated heights are **derived**. The regional constant is **assumed**. Raw building records include a more specific `height_detail`.
- EUBUCCO matching runs in metric EPSG:3035. An intersection-over-union of at least 0.85 is required to enrich an OSM footprint. Additional Microsoft-source shapes are admitted only when overlap with current OSM covers less than 1% of their footprint. Both thresholds are conservative engineering choices. Separate complexes, historical demolition, roof offsets, differing building-part granularity and missing input features still create errors.
- Road vertices use OSM node IDs, including at bridges and tunnels. Identical-looking line crossings without a shared node do not create a junction. Streets split at shared nodes, access barriers and coverage edges. A vehicular one-way tag alone permits running in either direction. Explicit pedestrian direction restrictions are applied.
- Motorways, trunks, construction, indoor/area ways, restricted access and conditional access are excluded. Major roads require evidence for walking. The final network represents mapped legal/access attributes. It lacks a field audit, timed site-opening model, curb survey and temporary construction feed. Some roads have a centerline where runners actually use a sidewalk, a potentially substantial shift in a narrow shadow.
- Park fraction uses actual metric intersection length with the union of nearby park/garden shapes. Unknown surface tags stay unknown. Coarse elevations use bilinear interpolation of a 3 × 3 median-smoothed DSM at junctions. The filter reduces rooftop noise and can flatten small hills. Stair and sidewalk grades can vary within an edge. The GPX track can preserve every horizontal bend even when reliable elevation at the bend is unavailable.

## Redistribution and offline use

The processed vector database and overview are offered under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Credit © OpenStreetMap contributors and EUBUCCO v0.2. The source data references, processing code and downloadable snapshot accompany the app. The offline overview is produced locally from this extract. The published OSM standard raster tile policy prohibits offline prefetch and bulk downloads. [OSM attribution](https://www.openstreetmap.org/copyright) · [OSMF tile policy](https://operations.osmfoundation.org/policies/tiles/)

The elevation samples are produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved. The organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30. Downstream redistribution must preserve the notices and obligations in Article 6. [Copernicus WorldDEM-30 licence](https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Data/DEM/resources/license/License-COPDEM-30.pdf)

### Pilot build on a memory-constrained host

The distributed Athens snapshot used a relation-aware pre-extract from the national PBF, followed by the same importer. The larger clipping rectangle encloses the street and footprint extents. The smart strategy completes multipolygon members. Retain the original replication timestamp so the downstream manifest identifies the source.

```sh
osmium extract --bbox 23.687,37.94,23.774,38.005 --strategy smart \
  --set-bounds '--output-header=osmosis_replication_timestamp!' \
  --output athens-buffer.osm.pbf greece-latest.osm.pbf
python -m backend.data --pbf athens-buffer.osm.pbf --eubucco EL30.parquet \
  --dem athens.tif --overview frontend/public/athens-context.geojson
```

### Metropolitan reproduction

Use the same Greece PBF and EUBUCCO partition as the central pilot. The metropolitan mosaic additionally uses the public [N38 E023 GLO-30 tile](https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_N38_00_E023_00_DEM/Copernicus_DSM_COG_10_N38_00_E023_00_DEM.tif). Its street rectangle is approximately 23 × 28 km. The reference pre-extract used the command below.

```sh
osmium extract --bbox 23.593,37.843,23.867,38.107 --strategy smart \
  --set-bounds '--output-header=osmosis_replication_timestamp!' \
  --output metro-buffer.osm.pbf greece-latest.osm.pbf
python -m backend.data --config data/greater-athens-config.json \
  --pbf metro-buffer.osm.pbf --eubucco EL30.parquet --dem south.tif \
  --dem-extra north.tif --overview data/greater-athens-context.geojson
```

The alternative `--download` input path reads URLs from the same city configuration. The metropolitan overview contains generalized roads, parks and labels and is served with a source revision. Detailed buildings and streets always use viewport queries.
