"""Indexed, immutable city snapshot with bounded geometry caches."""

import os
from collections import Counter
from collections.abc import Callable
from functools import lru_cache
from math import radians, tan

import numpy as np
import shapely
from pyproj import Geod, Transformer
from shapely import STRtree, box, intersection, union_all
from shapely.geometry import mapping, shape

from .solar import angles, sweep

Check = Callable[[], None]


def noop():
    pass


def collection(features):
    return {"type": "FeatureCollection", "features": features}


def feature(geom, properties):
    return {"type": "Feature", "geometry": geom, "properties": properties}


class ShadowBudgetExceeded(ValueError):
    """Viewport contains too many casting buildings for interactive delivery."""


class City:
    def __init__(self, raw):
        self.raw = raw
        self.forward = Transformer.from_crs(4326, raw["crs"], always_xy=True)
        self.inverse = Transformer.from_crs(raw["crs"], 4326, always_xy=True)
        self.center = tuple(raw["center"])
        self.zone = raw["timezone"]
        self.interval = max(
            1, min(900, int(os.getenv("APOLLORUN_SHADOW_SECONDS", "300")))
        )
        self.coverage = self.project(box(*raw.get("building_bounds", raw["bounds"])))
        self.buildings = raw["buildings"]
        self.edges = raw["edges"]
        self.elevation_edges = sum(
            e.get("elevation_start_m") is not None
            and e.get("elevation_end_m") is not None
            for e in self.edges
        )
        self.parks = raw.get("parks", [])
        self.places = raw.get("places", [])
        self.geom, self.index = {}, {}
        for layer, records in (
            ("buildings", self.buildings),
            ("streets", self.edges),
            ("parks", self.parks),
            ("places", self.places),
        ):
            geoms = np.array([shape(r["geometry"]) for r in records], dtype=object)
            self.geom[layer] = shapely.transform(
                geoms, self.forward.transform, interleaved=False
            )
            self.index[layer] = STRtree(self.geom[layer])
        self.heights = np.array([r["height_m"] for r in self.buildings], dtype=float)
        self.max_height = float(self.heights.max(initial=0))
        self.by_id = {str(e["id"]): i for i, e in enumerate(self.edges)}
        self.quality = dict(Counter(b["height_source"] for b in self.buildings))
        self._shadow = lru_cache(maxsize=16000)(self._make_shadow)
        self._exposure = lru_cache(maxsize=50000)(self._measure)
        self._vector = lru_cache(maxsize=2048)(self._solar_vector)

    def project(self, geom):
        return shapely.transform(geom, self.forward.transform, interleaved=False)

    def geographic(self, geom):
        return mapping(
            shapely.transform(geom, self.inverse.transform, interleaved=False)
        )

    def manifest(self):
        return {
            **{
                key: self.raw[key]
                for key in ("id", "name", "bounds", "center", "timezone", "crs")
            },
            "building_bounds": self.raw.get("building_bounds", self.raw["bounds"]),
            "quality": {
                "heights": self.quality,
                "buildings": len(self.buildings),
                "edges": len(self.edges),
                "parks": len(self.parks),
                "elevation_edges": self.elevation_edges,
            },
            "bucket_seconds": self.interval,
        }

    def viewport(self, bounds, check: Check = noop):
        area = self.project(box(*bounds))
        output = {}
        limits = {"buildings": 12000, "parks": 3000, "streets": 12000, "places": 1200}
        truncated = []
        for name, records in (
            ("buildings", self.buildings),
            ("streets", self.edges),
            ("parks", self.parks),
            ("places", self.places),
        ):
            ids = self.index[name].query(area, predicate="intersects")
            if len(ids) > limits[name]:
                truncated.append(name)
                # Keep the largest buildings, parks and longest roads at city scale.
                size = shapely.length if name == "streets" else shapely.area
                ranks = np.argpartition(size(self.geom[name][ids]), -limits[name])[
                    -limits[name] :
                ]
                ids = ids[ranks]
            features = []
            for position, i in enumerate(ids):
                if position % 256 == 0:
                    check()
                record = records[i]
                if name == "buildings":
                    props = {
                        key: record.get(key)
                        for key in ("id", "name", "height_m", "height_source")
                    }
                elif name == "streets":
                    props = {
                        key: record.get(key)
                        for key in ("id", "name", "highway", "surface", "park")
                    }
                else:
                    props = record.get("properties", {})
                features.append(feature(record["geometry"], props))
            output[name] = collection(features)
        return {**output, "generalized_layers": truncated}

    def bucket(self, epoch):
        return int(epoch) // self.interval * self.interval

    def _solar_vector(self, bucket):
        lon, lat = self.center
        azimuth, elevation = angles(bucket, lat, lon)
        if elevation <= 0:
            return 0.0, 0.0, True
        end_lon, end_lat, _ = Geod(ellps="WGS84").fwd(lon, lat, azimuth + 180, 100)
        x0, y0 = self.forward.transform(lon, lat)
        x1, y1 = self.forward.transform(end_lon, end_lat)
        scale = 1 / (100 * tan(radians(elevation)))
        return (x1 - x0) * scale, (y1 - y0) * scale, False

    def _make_shadow(self, index, bucket):
        dx, dy, _ = self._vector(bucket)
        h = self.heights[index]
        return sweep(self.geom["buildings"][index], dx * h, dy * h)

    def casters(self, target, bucket):
        dx, dy, _ = self._vector(bucket)
        longest_x, longest_y = self.max_height * dx, self.max_height * dy
        left, bottom, right, top = target.bounds
        search = box(
            left - max(longest_x, 0),
            bottom - max(longest_y, 0),
            right - min(longest_x, 0),
            top - min(longest_y, 0),
        )
        ids = self.index["buildings"].query(search)
        if not len(ids):
            return ids, search
        xmin, ymin, xmax, ymax = shapely.bounds(self.geom["buildings"][ids]).T
        xs, ys = dx * self.heights[ids], dy * self.heights[ids]
        keep = (
            (xmax + np.maximum(xs, 0) >= left)
            & (xmin + np.minimum(xs, 0) <= right)
            & (ymax + np.maximum(ys, 0) >= bottom)
            & (ymin + np.minimum(ys, 0) <= top)
        )
        return ids[keep], search

    def shadows(self, bounds, bucket, check: Check = noop):
        if self._vector(bucket)[2]:
            return collection([]), False
        area = self.project(box(*bounds))
        ids, search = self.casters(area, bucket)
        if len(ids) > 6000:
            raise ShadowBudgetExceeded(
                "Zoom in to calculate shadows for this viewport (6,000 casting buildings maximum)."
            )
        # Process chunks to permit cancellation and eliminate overlap across features.
        groups = []
        for start in range(0, len(ids), 128):
            check()
            polygons = [self._shadow(int(i), bucket) for i in ids[start : start + 128]]
            groups.append(union_all(intersection(polygons, area)))
        merged = union_all(groups)
        if merged.is_empty:
            return collection([]), not self.coverage.covers(search)
        polygons = [
            g
            for g in shapely.get_parts(merged)
            if g.geom_type in {"Polygon", "MultiPolygon"}
        ]
        return collection(
            [feature(self.geographic(g), {}) for g in polygons]
        ), not self.coverage.covers(search)

    def _measure(self, index: int, bucket: int):
        if self._vector(bucket)[2]:
            return 0.0, 0.0, True
        line = self.geom["streets"][index]
        ids, search = self.casters(line, bucket)
        if not self.coverage.covers(search):
            return None, None, False
        casts = [self._shadow(int(i), bucket) for i in ids]
        fragments = intersection(casts, line)
        shaded = min(1.0, max(0.0, union_all(fragments).length / line.length))
        return shaded, 1 - shaded, False

    def exposure(self, index, epoch):
        return self._exposure(index, self.bucket(epoch))
