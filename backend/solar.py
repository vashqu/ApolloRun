"""Clear-sky line-of-sight geometry for vertical prisms on a level plane."""

from datetime import UTC, date, datetime, time
from functools import lru_cache
from math import cos, radians, sin, tan
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd
from pvlib.solarposition import spa_python, sun_rise_set_transit_spa
from shapely import MultiPoint, Polygon, union_all
from shapely.affinity import translate
from shapely.geometry.base import BaseGeometry


def instant(value: datetime | str, zone: str) -> datetime:
    """Reject nonexistent/ambiguous civil times unless an explicit offset resolves them."""
    stamp = datetime.fromisoformat(value) if isinstance(value, str) else value
    tz = ZoneInfo(zone)
    if stamp.tzinfo is None:
        first = stamp.replace(tzinfo=tz, fold=0)
        second = stamp.replace(tzinfo=tz, fold=1)
        if first.utcoffset() != second.utcoffset():
            raise ValueError(
                "This local time is skipped or repeated at a clock change. Specify an explicit UTC offset."
            )
        stamp = first
    return stamp.astimezone(UTC)


@lru_cache(maxsize=8192)
def angles(epoch: int, lat: float, lon: float) -> tuple[float, float]:
    times = pd.DatetimeIndex([datetime.fromtimestamp(epoch, UTC)])
    result = spa_python(times, lat, lon, delta_t=None).iloc[0]
    return float(result.azimuth), float(result.elevation)


@lru_cache(maxsize=1024)
def events(day: date, lat: float, lon: float, zone: str) -> dict:
    noon = pd.DatetimeIndex([datetime.combine(day, time(12), ZoneInfo(zone))])
    result = sun_rise_set_transit_spa(noon, lat, lon, delta_t=None).iloc[0]
    return {
        key: None if pd.isna(result[key]) else result[key].isoformat()
        for key in ("sunrise", "sunset")
    }


def displacement(
    height: float, elevation: float, azimuth: float
) -> tuple[float, float]:
    if elevation <= 0:
        raise ValueError("The sun is below the geometric horizon.")
    length = height / tan(radians(elevation))
    return -length * sin(radians(azimuth)), -length * cos(radians(azimuth))


def sweep(footprint: BaseGeometry, dx: float, dy: float) -> BaseGeometry:
    """Minkowski sum with a closed segment, preserving concavities and courtyard holes."""
    if footprint.is_empty or (dx == 0 and dy == 0):
        return footprint
    if footprint.geom_type == "MultiPolygon":
        return union_all([sweep(part, dx, dy) for part in footprint.geoms])
    if not isinstance(footprint, Polygon):
        raise TypeError("A polygonal footprint is required.")
    rings = [footprint.exterior, *footprint.interiors]
    if len(rings) == 1 and abs(footprint.convex_hull.area - footprint.area) <= 1e-9:
        points = np.array(footprint.exterior.coords)
        return MultiPoint(np.concatenate([points, points + [dx, dy]])).convex_hull
    strips = [footprint, translate(footprint, dx, dy)]
    for ring in rings:
        for (x1, y1), (x2, y2) in zip(ring.coords, list(ring.coords)[1:]):
            if abs((x2 - x1) * dy - (y2 - y1) * dx) > 1e-10:
                strips.append(
                    Polygon(
                        [(x1, y1), (x2, y2), (x2 + dx, y2 + dy), (x1 + dx, y1 + dy)]
                    )
                )
    return union_all(strips)
