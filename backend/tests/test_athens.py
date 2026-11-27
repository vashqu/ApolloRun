"""Integration checks using the distributed central Athens pilot."""

from pathlib import Path

import numpy as np
import pytest
from shapely import LineString, Point, box, union_all
from shapely.geometry import shape

from backend.city import City
from backend.data import DATA, load_city
from backend.routing import Plan, Router
from backend.solar import instant


@pytest.fixture(scope="module")
def athens():
    return City(load_city(Path(DATA, "athens.json.gz")))


def test_shadow_polygons_against_independent_ray_visibility(athens):
    # Backtrace from the street/ground point toward the sun. Each building
    # obstructs only up to the ray distance at which its roof height is reached.
    bounds = [23.732, 37.9743, 23.7345, 37.9764]
    epoch = int(instant("2026-06-21T09:00", athens.zone).timestamp())
    bucket = athens.bucket(epoch)
    dx, dy, night = athens._vector(bucket)
    assert not night
    polygons, incomplete = athens.shadows(bounds, bucket)
    assert not incomplete
    merged = athens.project(
        union_all([shape(f["geometry"]) for f in polygons["features"]])
    )
    window = athens.project(box(*bounds))
    ids, _ = athens.casters(window, bucket)
    xy = np.random.default_rng(84).uniform(bounds[:2], bounds[2:], size=(150, 2))
    expected = []
    actual = []
    for lon, lat in xy:
        px, py = athens.forward.transform(lon, lat)
        hit = any(
            athens.geom["buildings"][i].intersects(
                LineString(
                    [
                        (px, py),
                        (px - dx * athens.heights[i], py - dy * athens.heights[i]),
                    ]
                )
            )
            for i in ids
        )
        expected.append(hit)
        actual.append(merged.covers(Point(px, py)))
    assert 0 < sum(expected) < len(expected)
    assert actual == expected


def test_real_athens_preference_changes_route(athens):
    router = Router(athens)
    plan = Plan(
        start=athens.center,
        departure="2026-06-21T09:00",
        weights={"sunlight": 3, "quality": 1, "distance": 3, "elevation": 1},
    )
    shade = router.plan(plan)["routes"][0]
    sun = router.plan(plan.model_copy(update={"mode": "sun"}))["routes"][0]
    assert shade["geometry"] != sun["geometry"]
    assert shade["stats"]["shade_pct"] > sun["stats"]["shade_pct"] + 5
    assert all(4750 <= r["stats"]["distance_m"] <= 5250 for r in [shade, sun])
