"""Read a versioned city snapshot. Heavy GIS imports are exclusive to the build command."""

import argparse
import gzip
import hashlib
import json
import math
import os
import re
import tempfile
from collections import Counter
from contextlib import ExitStack
from pathlib import Path
from zoneinfo import ZoneInfo

DATA = Path(__file__).resolve().parents[1] / "data"
PUBLIC_HIGHWAYS = {
    "footway",
    "pedestrian",
    "living_street",
    "residential",
    "unclassified",
    "service",
    "path",
    "steps",
    "tertiary",
    "secondary",
    "track",
    "road",
}
FOOT_ALLOWED = {"yes", "designated", "permissive", "official"}
RESTRICTED = {
    "private",
    "no",
    "customers",
    "permit",
    "military",
    "delivery",
    "destination",
    "agricultural",
    "forestry",
    "use_sidepath",
    "discouraged",
}


def snapshot_path():
    return Path(os.environ.get("APOLLORUN_DATA", DATA / "athens.json.gz"))


def load_city(path=None):
    source = Path(path) if path is not None else snapshot_path()
    with gzip.open(source, "rt", encoding="utf-8") as stream:
        city = json.load(stream)
    if city.get("schema_version") != 1:
        raise ValueError(f"Unsupported data schema in {source}")
    return city


def height(tags, level_height_m, fallback_height_m):
    """Only unambiguous single values are accepted. Unspecified height units are metres."""
    raw = tags.get("height", "").strip().lower()
    match = re.fullmatch(r"(\d+(?:\.\d+)?)\s*(m|meters|metres|ft|feet|')?", raw)
    if match:
        scale = 0.3048 if match[2] in ("ft", "feet", "'") else 1
        metres = float(match[1]) * scale
        if 0 < metres < 1000:
            return round(metres, 2), "recorded", "osm:height"
    levels = tags.get("building:levels", "")
    if re.fullmatch(r"\d+(?:\.\d+)?", levels) and 0 < float(levels) < 200:
        return (
            round(float(levels) * level_height_m, 2),
            "derived",
            "osm:building:levels",
        )
    return fallback_height_m, "assumed", "city fallback"


def pedestrian(tags):
    foot = tags.get("foot", "")
    high = tags.get("highway", "")
    if tags.get("area") == "yes" or tags.get("indoor") == "yes":
        return False
    if (
        tags.get("construction")
        or tags.get("foot:conditional")
        or tags.get("access:conditional")
    ):
        return False
    if foot in RESTRICTED or (
        foot not in FOOT_ALLOWED and tags.get("access") in RESTRICTED
    ):
        return False
    if high in {
        "cycleway",
        "primary",
        "primary_link",
        "secondary_link",
        "tertiary_link",
    }:
        sidewalk = tags.get("sidewalk") in {"yes", "both", "right", "left"}
        return foot in FOOT_ALLOWED or (high != "cycleway" and sidewalk)
    if high not in PUBLIC_HIGHWAYS or tags.get("sidewalk") == "separate":
        return False
    return tags.get("service") not in {
        "driveway",
        "parking_aisle",
        "drive-through",
        "emergency_access",
    }


def blocked_node(tags):
    if tags.get("foot") in RESTRICTED or tags.get("locked") == "yes":
        return True
    if tags.get("foot") not in FOOT_ALLOWED and tags.get("access") in RESTRICTED:
        return True
    return (
        tags.get("barrier") in {"wall", "fence", "retaining_wall", "hedge", "block"}
        and tags.get("foot") not in FOOT_ALLOWED
    )


def _inside(x, y, bbox):
    return bbox[0] <= x <= bbox[2] and bbox[1] <= y <= bbox[3]


def _name(tags):
    return tags.get("name:en") or tags.get("name") or ""


def _feature(geometry, **properties):
    return {"type": "Feature", "geometry": geometry, "properties": properties}


def _place(tags):
    if tags.get("place") in {"neighbourhood", "quarter", "suburb"}:
        return "neighborhood"
    if tags.get("tourism") in {"museum", "attraction"} or tags.get("historic") in {
        "monument",
        "archaeological_site",
    }:
        return "landmark"
    if tags.get("natural") == "peak":
        return "landmark"
    return None


def _polygons(geometry):
    from shapely import get_parts, make_valid, union_all

    repaired = geometry if geometry.is_valid else make_valid(geometry)
    pieces = [
        part
        for part in get_parts(repaired)
        if part.geom_type in ("Polygon", "MultiPolygon")
    ]
    return union_all(pieces) if pieces else None


def read_osm(config, pbf):
    import osmium
    from shapely import box, from_wkb
    from shapely.geometry import mapping

    bbox = config["bounds"]
    padded = box(*config["building_bounds"])
    factory = osmium.geom.WKBFactory()
    ways, buildings, parks, places = [], [], [], []
    blocked = set()

    def add_place(tags, xy):
        kind = _place(tags)
        if kind and _name(tags) and _inside(*xy, bbox):
            places.append(
                _feature(
                    {"type": "Point", "coordinates": list(xy)},
                    name=_name(tags),
                    kind=kind,
                )
            )

    # The libosmium area assembler stitches relation members and retains interior rings.
    processor = (
        osmium.FileProcessor(str(pbf))
        .with_areas()
        .with_filter(
            osmium.filter.KeyFilter(
                "highway",
                "building",
                "leisure",
                "place",
                "barrier",
                "natural",
                "tourism",
                "historic",
                "foot",
                "access",
                "landuse",
                "locked",
            )
        )
    )
    for item in processor:
        tags = item.tags
        if item.is_node():
            if not _inside(item.lon, item.lat, bbox):
                continue
            if blocked_node(tags):
                blocked.add(item.id)
            add_place(tags, (item.lon, item.lat))
        elif item.is_way() and "highway" in tags and pedestrian(tags):
            nodes = item.nodes
            # A clipped street ends at its last real OSM node inside the routing box.
            if not any(
                n.location.valid() and _inside(n.lon, n.lat, bbox) for n in nodes
            ):
                continue
            refs = [
                (n.ref, n.lon, n.lat)
                if n.location.valid() and _inside(n.lon, n.lat, bbox)
                else None
                for n in nodes
            ]
            ways.append((item.id, dict(tags), refs))
        elif item.is_area():
            building = tags.get("building") not in {None, "no", "construction", "ruins"}
            park = (
                tags.get("leisure") in {"park", "garden", "nature_reserve"}
                or tags.get("landuse") == "recreation_ground"
            )
            if not (building or park or _place(tags)):
                continue
            try:
                geom = from_wkb(factory.create_multipolygon(item))
            except (RuntimeError, osmium.InvalidLocationError):
                continue
            if not padded.intersects(geom):
                continue
            geom = _polygons(geom)
            if geom is None or geom.is_empty:
                continue
            source_id = f"{'w' if item.from_way() else 'r'}{item.orig_id()}"
            add_place(tags, geom.representative_point().coords[0])
            if building:
                metres, source, detail = height(
                    tags, config["level_height_m"], config["fallback_height_m"]
                )
                buildings.append(
                    {
                        "id": source_id,
                        "geometry": mapping(geom),
                        "height_m": metres,
                        "height_source": source,
                        "height_detail": detail,
                        "name": _name(tags),
                    }
                )
            if park:
                parks.append(
                    _feature(mapping(geom), id=source_id, name=_name(tags), kind="park")
                )
    with osmium.io.Reader(str(pbf)) as reader:
        snapshot = reader.header().get("osmosis_replication_timestamp")
    return buildings, parks, places, split_edges(ways, blocked), snapshot


def split_edges(ways, blocked):
    """Split at shared OSM nodes and end ways at access barriers or the extract boundary."""
    usage = Counter(n[0] for _, _, refs in ways for n in refs if n is not None)
    edges = []
    for way_id, tags, refs in ways:
        forward = (
            tags.get("oneway:foot") not in {"-1", "reverse"}
            and tags.get("foot:forward") not in RESTRICTED
        )
        backward = (
            tags.get("oneway:foot") not in {"yes", "1", "true"}
            and tags.get("foot:backward") not in RESTRICTED
        )
        if not (forward or backward):
            continue
        fragment = []
        seq = 0
        for node in [*refs, None]:
            gap = node is None or node[0] in blocked
            if not gap and (not fragment or node[0] != fragment[-1][0]):
                fragment.append(node)
            if gap or usage[node[0]] > 1:
                if len(fragment) >= 2 and fragment[0][0] != fragment[-1][0]:
                    points = fragment if forward else fragment[::-1]
                    edges.append(
                        {
                            "u": str(points[0][0]),
                            "v": str(points[-1][0]),
                            "id": f"w{way_id}-{seq}",
                            "geometry": {
                                "type": "LineString",
                                "coordinates": [n[1:] for n in points],
                            },
                            "name": _name(tags),
                            "highway": tags["highway"],
                            "surface": tags.get("surface", "unknown"),
                            "oneway": not (forward and backward),
                        }
                    )
                    seq += 1
                fragment = [] if gap else [node]
    return edges


def enrich_buildings(buildings, parquet, bounds, config):
    """Join high-IoU matches and add disjoint Microsoft footprints, preserving OSM priority."""
    import pyarrow.dataset as ds
    from pyproj import Transformer
    from shapely import STRtree, box, from_wkb, transform
    from shapely.geometry import mapping, shape

    forward = Transformer.from_crs(4326, 3035, always_xy=True)
    inverse = Transformer.from_crs(3035, 4326, always_xy=True)
    region = transform(box(*bounds), forward.transform, interleaved=False)
    x0, y0, x1, y1 = region.bounds
    existing = [
        transform(shape(b["geometry"]), forward.transform, interleaved=False)
        for b in buildings
    ]
    index = STRtree(existing)
    columns = [
        "id",
        "geometry_source",
        "geometry",
        "height",
        "height_source",
        "floors",
        "floors_source",
    ]
    filtering = (
        (ds.field(("bbox", "xmin")) <= x1)
        & (ds.field(("bbox", "xmax")) >= x0)
        & (ds.field(("bbox", "ymin")) <= y1)
        & (ds.field(("bbox", "ymax")) >= y0)
    )
    batches = ds.dataset(str(parquet)).to_batches(
        columns=columns, filter=filtering, batch_size=4096
    )
    for batch in batches:
        for record in batch.to_pylist():
            geom = _polygons(from_wkb(record["geometry"]))
            if geom is None or geom.area < 3 or not region.intersects(geom):
                continue
            hits = index.query(geom, predicate="intersects")
            match = None
            overlap = 0.0
            for i in hits:
                intersection = existing[i].intersection(geom).area
                overlap += intersection
                union = existing[i].area + geom.area - intersection
                if intersection / union >= 0.85:
                    match = int(i)
            metres = record["height"]
            valid_height = (
                metres is not None and math.isfinite(metres) and 0 < metres < 1000
            )
            if valid_height:
                metres, source, detail = (
                    round(float(metres), 1),
                    "derived",
                    f"eubucco:{record['height_source']}",
                )
            else:
                metres, source, detail = (
                    config["fallback_height_m"],
                    "assumed",
                    "city fallback",
                )
            if match is not None:
                b = buildings[match]
                if b["height_source"] == "assumed" and valid_height:
                    b.update(
                        height_m=metres, height_source=source, height_detail=detail
                    )
            elif overlap < 0.01 * geom.area and record["geometry_source"] == "msft":
                geographic = transform(geom, inverse.transform, interleaved=False)
                buildings.append(
                    {
                        "id": f"eu-{record['id']}",
                        "geometry": mapping(geographic),
                        "height_m": metres,
                        "height_source": source,
                        "height_detail": detail,
                        "name": "",
                    }
                )


def enrich_edges(edges, parks, crs, dem_path):
    from pyproj import Transformer
    from shapely import STRtree, transform, union_all
    from shapely.geometry import shape

    projection = Transformer.from_crs(4326, crs, always_xy=True).transform
    park_shapes = [
        transform(shape(p["geometry"]), projection, interleaved=False) for p in parks
    ]
    tree = STRtree(park_shapes)
    elevation = sample_elevations(edges, dem_path) if dem_path else {}
    for edge in edges:
        line = transform(shape(edge["geometry"]), projection, interleaved=False)
        hits = tree.query(line, predicate="intersects")
        inside_length = (
            line.intersection(union_all([park_shapes[i] for i in hits])).length
            if len(hits)
            else 0
        )
        edge["length_m"] = round(line.length, 2)
        fraction = (
            round(min(1, inside_length / line.length), 3) if line.length > 0 else 0
        )
        edge["park_fraction"] = fraction
        edge["park"] = fraction >= 0.5
        coords = edge["geometry"]["coordinates"]
        edge["elevation_start_m"] = elevation.get(tuple(coords[0]))
        edge["elevation_end_m"] = elevation.get(tuple(coords[-1]))


def sample_elevations(edges, dem_path):
    """Interpolate a 3 × 3 median-smoothed surface at each distinct junction."""
    import numpy as np
    import rasterio
    from pyproj import Transformer
    from rasterio.windows import Window

    coordinates = sorted(
        {
            tuple(p)
            for e in edges
            for p in (e["geometry"]["coordinates"][0], e["geometry"]["coordinates"][-1])
        }
    )
    with rasterio.open(dem_path) as src:
        x, y = Transformer.from_crs(4326, src.crs, always_xy=True).transform(
            *zip(*coordinates)
        )
        cols, rows = ~src.transform * (np.asarray(x), np.asarray(y))
        cols, rows = cols - 0.5, rows - 0.5
        left, top = math.floor(cols.min()) - 1, math.floor(rows.min()) - 1
        width, height_px = (
            math.ceil(cols.max()) - left + 2,
            math.ceil(rows.max()) - top + 2,
        )
        if max(width, height_px) > 12000:
            raise ValueError("DEM sampling window too large. Split the city region.")
        raster = (
            src.read(
                1,
                window=Window(left, top, width, height_px),
                boundless=True,
                masked=True,
            )
            .astype(float)
            .filled(np.nan)
        )
        neighborhoods = np.lib.stride_tricks.sliding_window_view(raster, (3, 3))
        surface = np.median(neighborhoods, axis=(-1, -2))
        sx, sy = cols - left - 1, rows - top - 1
        ix, iy = np.floor(sx).astype(int), np.floor(sy).astype(int)
        # An integer point can be the very last pixel center in the window.
        jx, jy = (
            np.minimum(ix + 1, surface.shape[1] - 1),
            np.minimum(iy + 1, surface.shape[0] - 1),
        )
        fx, fy = sx - ix, sy - iy
        values = (
            (1 - fx) * (1 - fy) * surface[iy, ix]
            + fx * (1 - fy) * surface[iy, jx]
            + (1 - fx) * fy * surface[jy, ix]
            + fx * fy * surface[jy, jx]
        )
    return {
        coord: round(float(v), 1)
        for coord, v in zip(coordinates, values)
        if math.isfinite(v)
    }


def enrich_with_terrain(edges, parks, config, dem, extra):
    if not extra:
        enrich_edges(edges, parks, config["crs"], dem)
        return
    if dem is None:
        raise ValueError("Additional elevation tiles need a primary DEM")
    import rasterio
    from rasterio.merge import merge
    from rasterio.warp import transform_bounds

    with ExitStack() as stack:
        tiles = [stack.enter_context(rasterio.open(path)) for path in [dem, *extra]]
        west, south, east, north = transform_bounds(
            4326, tiles[0].crs, *config["bounds"]
        )
        dx, dy = tiles[0].res
        bounds = (west - 4 * dx, south - 4 * dy, east + 4 * dx, north + 4 * dy)
        if (east - west) * (north - south) / (dx * dy) > 25_000_000:
            raise ValueError("Split the region into smaller elevation mosaics")
        with tempfile.TemporaryDirectory() as staging:
            mosaic = Path(staging) / "terrain.tif"
            merge(
                tiles,
                bounds=bounds,
                dst_path=str(mosaic),
                nodata=-9999,
                dtype="float32",
                target_aligned_pixels=True,
            )
            enrich_edges(edges, parks, config["crs"], mosaic)


def save_json(path, content, compress=False):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        temp_path = Path(tmp.name)
    try:
        opener = gzip.open if compress else open
        with opener(temp_path, "wt", encoding="utf8") as stream:
            json.dump(
                content,
                stream,
                separators=(",", ":"),
                ensure_ascii=False,
                allow_nan=False,
            )
        os.chmod(temp_path, 0o644)
        os.replace(temp_path, path)
    finally:
        temp_path.unlink(missing_ok=True)


def write_overview(city, path):
    from collections import defaultdict

    from shapely import line_merge, simplify, to_geojson, union_all
    from shapely.geometry import shape

    def simplified(geom):
        geom = simplify(geom, 0.00004, preserve_topology=True)
        return json.loads(to_geojson(geom))

    roads = defaultdict(list)
    for edge in city["edges"]:
        if edge["highway"] in {"primary", "secondary", "tertiary", "pedestrian"}:
            roads[(edge["highway"], edge["name"])].append(shape(edge["geometry"]))
    features = [
        _feature(
            simplified(line_merge(union_all(lines))),
            kind="road",
            name=name,
            highway=highway,
        )
        for (highway, name), lines in roads.items()
    ]
    features.extend(
        _feature(simplified(shape(p["geometry"])), **p["properties"])
        for p in city["parks"]
    )
    features.extend(city["places"])
    save_json(path, {"type": "FeatureCollection", "features": features})


def download(url, destination, refresh):
    from urllib.request import urlopen

    if destination.is_file() and not refresh:
        return destination
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=destination.parent, delete=False) as tmp:
        temp_path = Path(tmp.name)
        try:
            with urlopen(url, timeout=180) as source:
                while block := source.read(1024 * 1024):
                    tmp.write(block)
            tmp.close()
            os.replace(temp_path, destination)
        finally:
            temp_path.unlink(missing_ok=True)
    return destination


def main():
    parser = argparse.ArgumentParser(
        description="Prepare a city snapshot from OSM, and optionally EUBUCCO and a DEM."
    )
    parser.add_argument("--config", type=Path, default=DATA / "athens-config.json")
    parser.add_argument("--pbf", type=Path)
    parser.add_argument("--eubucco", type=Path)
    parser.add_argument("--dem", type=Path)
    parser.add_argument("--dem-extra", type=Path, action="append", default=[])
    parser.add_argument(
        "--download",
        action="store_true",
        help="Fetch missing configured sources into --cache",
    )
    parser.add_argument(
        "--refresh",
        action="store_true",
        help="Fetch the sources again, even when cached",
    )
    parser.add_argument("--cache", type=Path, default=Path(".cache/apollorun"))
    parser.add_argument("--output", type=Path)
    parser.add_argument("--overview", type=Path)
    args = parser.parse_args()
    config = json.loads(args.config.read_text())
    ZoneInfo(config["timezone"])
    if not config["level_height_m"] > 0 or not config["fallback_height_m"] > 0:
        parser.error("Set positive height estimates")
    for key in ("bounds", "building_bounds"):
        west, south, east, north = config[key]
        if not (-180 <= west < east <= 180 and -90 <= south < north <= 90):
            parser.error(f"Invalid {key}")
    if not all(
        _inside(*p, config["building_bounds"])
        for p in (config["bounds"][:2], config["bounds"][2:])
    ):
        parser.error("building_bounds must contain bounds")
    paths = {}
    for key, suffix in (("pbf", ".osm.pbf"), ("eubucco", ".parquet"), ("dem", ".tif")):
        local = getattr(args, key)
        url = config.get(f"{key}_url")
        if args.download and not local and url:
            cache_key = hashlib.sha256(url.encode()).hexdigest()[:16]
            local = download(url, args.cache / f"{cache_key}{suffix}", args.refresh)
        if local:
            paths[key] = local
    if "pbf" not in paths:
        parser.error("Supply --pbf or --download")
    buildings, parks, places, edges, snapshot = read_osm(config, paths["pbf"])
    if not edges or not buildings:
        raise ValueError(
            "Empty street or building layer. Check bounds and source coverage."
        )
    if "eubucco" in paths:
        enrich_buildings(buildings, paths["eubucco"], config["building_bounds"], config)
    extra = args.dem_extra.copy()
    if args.download and not extra:
        for url in config.get("dem_extra_urls", []):
            key = hashlib.sha256(url.encode()).hexdigest()[:16]
            extra.append(download(url, args.cache / f"{key}.tif", args.refresh))
    enrich_with_terrain(edges, parks, config, paths.get("dem"), extra)
    paths.update({f"dem_{n + 2}": path for n, path in enumerate(extra)})
    hashes = {}
    for source, local in paths.items():
        with local.open("rb") as stream:
            hashes[source] = hashlib.file_digest(stream, "sha256").hexdigest()
    city = {
        **config,
        "schema_version": 1,
        "snapshot": snapshot,
        "input_sha256": hashes,
        "buildings": buildings,
        "edges": edges,
        "parks": parks,
        "places": places,
        "height_counts": dict(Counter(b["height_source"] for b in buildings)),
        "elevation_source": config.get("dem_name", "User-supplied elevation raster")
        if "dem" in paths
        else None,
    }
    output = args.output or DATA / f"{config['id']}.json.gz"
    save_json(output, city, compress=True)
    if args.overview:
        write_overview(city, args.overview)
    print(
        f"{output}: {len(buildings)} buildings, {len(edges)} edges, {len(parks)} parks, {len(places)} labels"
    )


if __name__ == "__main__":
    main()
