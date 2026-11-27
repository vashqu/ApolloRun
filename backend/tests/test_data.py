"""Synthetic regression cases for the ingestion policy, plus shipped Athens integrity checks."""

import math

import pytest
from shapely.geometry import shape

from backend.data import blocked_node, height, load_city, pedestrian, split_edges


@pytest.mark.parametrize(
    ("tags", "metres", "source"),
    [
        ({"height": "26.5 m", "building:levels": "3"}, 26.5, "recorded"),
        ({"height": "30 ft"}, 9.14, "recorded"),
        ({"height": "6;12", "building:levels": "3"}, 9.3, "derived"),
        ({"height": "0", "building:levels": "5.5"}, 17.05, "derived"),
        ({"height": "unknown"}, 10, "assumed"),
        ({"building:levels": "-4"}, 10, "assumed"),
    ],
)
def test_height_provenance(tags, metres, source):
    assert height(tags, 3.1, 10)[:2] == (metres, source)


@pytest.mark.parametrize(
    "tags",
    [
        {"highway": "motorway", "foot": "yes"},
        {"highway": "cycleway"},
        {"highway": "footway", "access": "private"},
        {"highway": "residential", "foot": "no"},
        {"highway": "steps", "access:conditional": "yes @ (11:00-13:00)"},
        {"highway": "pedestrian", "area": "yes"},
        {"highway": "service", "service": "parking_aisle"},
        {"highway": "residential", "foot": "use_sidepath"},
    ],
)
def test_access_exclusions(tags):
    assert not pedestrian(tags)


def test_foot_override_and_barriers():
    assert pedestrian({"highway": "service", "access": "private", "foot": "yes"})
    assert blocked_node({"barrier": "gate", "locked": "yes"})
    assert not blocked_node({"barrier": "bollard"})


def test_split_at_junction_keep_bends_barriers_and_direction():
    n = [(i, 20 + i * 0.001, 37.0) for i in range(7)]
    ways = [
        (11, {"highway": "residential", "oneway": "yes"}, n[:5]),
        (22, {"highway": "footway", "oneway:foot": "-1"}, [n[2], n[5]]),
        (33, {"highway": "path"}, [n[4], n[6]]),
    ]
    edges = split_edges(ways, {3})
    assert {(e["u"], e["v"]) for e in edges} == {("0", "2"), ("5", "2"), ("4", "6")}
    assert edges[0]["oneway"] is False
    assert edges[0]["geometry"]["coordinates"] == [p[1:] for p in n[:3]]
    assert edges[1]["oneway"] is True


def test_real_athens_snapshot_integrity():
    city = load_city()
    if city["id"] != "athens":
        pytest.skip("Athens integration fixture is not the active snapshot")
    assert len(city["buildings"]) > 1000 and len(city["edges"]) > 1000
    assert len(city["parks"]) >= 10 and len(city["places"]) >= 10
    assert sum(city["height_counts"].values()) == len(city["buildings"])
    assert len({e["id"] for e in city["edges"]}) == len(city["edges"])
    nodes = {}
    for edge in city["edges"]:
        coords = edge["geometry"]["coordinates"]
        for node, point in ((edge["u"], coords[0]), (edge["v"], coords[-1])):
            assert nodes.setdefault(node, point) == point
        assert edge["length_m"] > 0 and 0 <= edge["park_fraction"] <= 1
        assert edge["elevation_start_m"] is None or math.isfinite(
            edge["elevation_start_m"]
        )
    assert all(
        shape(p["geometry"]).is_valid and p["height_m"] > 0 for p in city["buildings"]
    )
