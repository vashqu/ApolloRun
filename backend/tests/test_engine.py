"""Analytical fixtures are intentionally synthetic and never served by the app."""

import itertools
import math
from datetime import date, datetime, timedelta

import pytest
import shapely
from pyproj import Transformer
from shapely import LineString, Point, Polygon, box, union_all
from shapely.geometry import mapping, shape

from backend.city import City
from backend.main import daylight
from backend.routing import Plan, Router, exposure_penalty, permitted
from backend.solar import angles, displacement, events, instant, sweep


@pytest.fixture
def grid():
    to_geo = Transformer.from_crs(32634, 4326, always_xy=True)
    x, y = Transformer.from_crs(4326, 32634, always_xy=True).transform(23.73, 37.98)

    def geo(obj):
        return mapping(shapely.transform(obj, to_geo.transform, interleaved=False))

    def xy(i, j):
        return x + i * 200, y + j * 200

    edges = []
    for i in range(-6, 7):
        for j in range(-6, 7):
            for a, b in ((i + 1, j), (i, j + 1)):
                if a > 6 or b > 6:
                    continue
                edges.append(
                    {
                        "id": str(len(edges)),
                        "u": f"{i}/{j}",
                        "v": f"{a}/{b}",
                        "name": "Test path",
                        "highway": "footway",
                        "surface": "paved",
                        "geometry": geo(LineString([xy(i, j), xy(a, b)])),
                        "elevation_start_m": 100 + i,
                        "elevation_end_m": 100 + a,
                    }
                )
    return {
        "id": "test",
        "name": "Synthetic grid",
        "timezone": "Europe/Athens",
        "crs": "EPSG:32634",
        "center": [23.73, 37.98],
        "bounds": [23.65, 37.92, 23.82, 38.03],
        "edges": edges,
        "parks": [],
        "buildings": [
            {
                "id": "a",
                "height_source": "derived",
                "height_m": 10,
                "geometry": geo(box(x + 20, y + 5, x + 40, y + 15)),
            },
            {
                "id": "b",
                "height_source": "assumed",
                "height_m": 10,
                "geometry": geo(box(x + 30, y + 5, x + 50, y + 15)),
            },
        ],
    }


def test_solar_nrel_reference():
    epoch = instant("2003-10-17T12:30:30-07:00", "UTC").timestamp()
    azimuth, elevation = angles(int(epoch), 39.742476, -105.1786)
    assert azimuth == pytest.approx(194.34024, abs=0.002)
    assert elevation == pytest.approx(39.87205, abs=0.002)


def test_sunrise_and_dst():
    # Athens's spring gap and autumn fold are both in its 03:00 hour.
    for wall in ("2026-03-29T03:30", "2026-10-25T03:30"):
        with pytest.raises(ValueError):
            instant(wall, "Europe/Athens")
    assert instant("2026-10-25T03:30+03:00", "Europe/Athens") + timedelta(
        hours=1
    ) == instant("2026-10-25T03:30+02:00", "Europe/Athens")
    local = events(date(2026, 6, 21), 37.98, 23.73, "Europe/Athens")
    assert datetime.fromisoformat(local["sunrise"]).hour == 6
    assert datetime.fromisoformat(local["sunset"]).hour == 20
    assert (
        len(daylight(date(2026, 3, 29), "Europe/Athens", 23.73, 37.98)["samples"]) == 46
    )
    assert (
        len(daylight(date(2026, 10, 25), "Europe/Athens", 23.73, 37.98)["samples"])
        == 50
    )


def test_known_shadow_lengths_and_directions():
    assert displacement(10, 45, 90) == pytest.approx((-10, 0))
    dx, dy = displacement(20, 45, 180)
    assert sweep(box(0, 0, 4, 8), dx, dy).area == pytest.approx(112.0)
    assert dy == pytest.approx(20)
    assert math.hypot(*displacement(10, 1, 23)) > 570


def test_concavity_courtyard_and_overlap():
    footprint = Polygon([(0, 0), (8, 0), (8, 2), (2, 2), (2, 8), (0, 8)])
    cast = sweep(footprint, 0, -1)
    assert not cast.covers(Point(5, 3))
    assert cast.area == pytest.approx(36)
    courtyard = Polygon(
        [(0, 0), (10, 0), (10, 10), (0, 10)], holes=[[(2, 2), (2, 8), (8, 8), (8, 2)]]
    )
    h = sweep(courtyard, 1, 0)
    assert h.area == pytest.approx(80)
    assert (
        union_all([sweep(box(0, 0, 5, 5), 5, 0), sweep(box(5, 0, 10, 5), 5, 0)]).area
        == 75
    )


def test_exact_street_exposure_and_off_view_casters(grid):
    city = City(grid)
    city._vector = lambda bucket: (0, -1, False)
    index = next(
        i for i, e in enumerate(city.edges) if e["u"] == "0/0" and e["v"] == "1/0"
    )
    shaded, sun, night = city.exposure(index, 0)
    assert shaded == pytest.approx(0.15, abs=1e-6)
    assert sun == pytest.approx(0.85, abs=1e-6)
    assert not night
    bounds = city.geom["streets"][index].bounds
    area = box(bounds[0] + 20, bounds[1] - 3, bounds[0] + 30, bounds[1] - 1)
    viewport = shape(city.geographic(area)).bounds
    assert city.shadows(viewport, 0)[0]["features"]
    assert city.manifest()["quality"]["heights"] == {"derived": 1, "assumed": 1}


def test_night_and_boundary(grid):
    city = City(grid)
    assert city.exposure(
        0, instant("2026-07-01T01:00", "Europe/Athens").timestamp()
    ) == (0.0, 0.0, True)
    city.coverage = box(0, 0, 1, 1)
    assert city.exposure(
        0, instant("2026-07-01T15:00", "Europe/Athens").timestamp()
    ) == (None, None, False)


def test_access_restrictions():
    assert not permitted({"highway": "motorway"})
    assert not permitted({"highway": "residential", "foot": "no"})
    assert not permitted({"highway": "path", "access": "private"})
    assert permitted({"highway": "path", "access": "private", "foot": "designated"})


def test_costs():
    assert exposure_penalty("shade", 0.2, 0.8) > exposure_penalty("shade", 0.7, 0.3)
    assert exposure_penalty("sun", 0.2, 0.8) < exposure_penalty("sun", 0.7, 0.3)
    assert exposure_penalty("balanced", 0.4, 0.6) < exposure_penalty(
        "balanced", 0.8, 0.2
    )
    assert exposure_penalty("ignore", None, None) == 0


def test_route_distance_connectivity_arrivals(grid):
    city = City(grid)
    calls = []

    def expose(i, epoch):
        calls.append(epoch)
        return (0.25, 0.75, False) if epoch % 1800 < 900 else (0.75, 0.25, False)

    city.exposure = expose
    plan = Plan(
        start=city.center, distance_km=4, departure="2026-07-01T10:00", pace_min_km=6
    )
    alternatives = Router(city).plan(plan)["routes"]
    assert len(alternatives) == 3
    for route in alternatives:
        stats, segments = route["stats"], route["segments"]
        assert 3800 <= stats["distance_m"] <= 4200
        assert stats["repeat_pct"] < 5
        assert (
            route["geometry"]["coordinates"][0] == route["geometry"]["coordinates"][-1]
        )
        for first, last in itertools.pairwise(segments):
            assert (
                first["geometry"]["coordinates"][-1]
                == last["geometry"]["coordinates"][0]
            )
            delta = datetime.fromisoformat(last["arrival"]) - datetime.fromisoformat(
                first["arrival"]
            )
            assert delta.total_seconds() == pytest.approx(
                first["length_m"] * 0.36, abs=1e-5
            )
        assert stats["sun_pct"] + stats["shade_pct"] == pytest.approx(100)
        assert stats["gain_m"] == stats["loss_m"]
    assert max(calls) - min(calls) > 900


def test_surface_and_direction_filters(grid):
    first = grid["edges"][0]
    first.update({"oneway": True, "surface": "gravel"})
    router = Router(City(grid))
    assert not router.graph.has_edge(first["v"], first["u"])
    prefs = Plan(start=grid["center"], departure="2026-07-01T01:00", avoid_unpaved=True)
    assert math.isinf(router.make_costs(prefs)[1][0])
    with pytest.raises(ValueError, match="outside"):
        router.plan(prefs.model_copy(update={"start": (0.0, 0.0)}))
