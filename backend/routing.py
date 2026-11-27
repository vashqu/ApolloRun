"""Deterministic waypoint search and arrival-time-dependent route ranking."""

import itertools
import math
from dataclasses import dataclass
from datetime import UTC, datetime
from hashlib import blake2b
from typing import Literal

import networkx as nx
import numpy as np
from pydantic import BaseModel, ConfigDict, Field, field_validator
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import dijkstra
from scipy.spatial import cKDTree

from .city import Check, City, noop
from .solar import instant


class Weights(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    sunlight: float = Field(1, ge=0, le=5)
    quality: float = Field(1, ge=0, le=5)
    elevation: float = Field(1, ge=0, le=5)
    distance: float = Field(2, ge=0, le=5)


class Plan(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    start: tuple[float, float]
    destination: tuple[float, float] | None = None
    distance_km: float = Field(5, ge=0.2, le=42.2)
    departure: datetime
    pace_min_km: float = Field(6, ge=2, le=30)
    mode: Literal["shade", "sun", "balanced", "ignore"] = "shade"
    max_gain_m: float | None = Field(None, ge=0, le=5000)
    prefer_parks: bool = True
    avoid_stairs: bool = False
    avoid_unpaved: bool = False
    minimize_repeats: bool = True
    weights: Weights = Weights()
    tolerance: float = Field(0.05, ge=0.01, le=0.30)

    @field_validator("start", "destination")
    @classmethod
    def valid_point(cls, value):
        if value and not (-180 <= value[0] <= 180 and -85 <= value[1] <= 85):
            raise ValueError("Coordinates must be longitude, latitude.")
        return value


UNPAVED = {
    "unpaved",
    "dirt",
    "earth",
    "gravel",
    "fine_gravel",
    "ground",
    "sand",
    "mud",
    "grass",
    "woodchips",
    "pebblestone",
    "compacted",
}
PREFER = {"footway", "pedestrian", "path", "living_street", "track", "steps"}


def permitted(edge):
    if edge.get("foot") in {"no", "private", "use_sidepath"}:
        return False
    if edge.get("access") in {"no", "private"} and edge.get("foot") not in {
        "yes",
        "designated",
        "permissive",
    }:
        return False
    return edge.get("highway") not in {
        "motorway",
        "motorway_link",
        "trunk",
        "trunk_link",
        "construction",
        "proposed",
        "raceway",
    }


def exposure_penalty(mode, shade, sun):
    if mode == "ignore":
        return 0.0
    if shade is None or sun is None:
        return 0.55
    if mode == "balanced":
        return abs(sun - shade)
    return sun if mode == "shade" else shade


@dataclass
class Candidate:
    path: list
    length: float
    repeat: float
    quality: float
    gain: float | None
    loss: float | None
    park: float
    visited: set
    rank: float


class Router:
    def __init__(self, city: City):
        self.city = city
        self.graph = nx.MultiDiGraph()
        self.xy = {}
        self.lengths = np.array([g.length for g in city.geom["streets"]])
        for index, edge in enumerate(city.edges):
            if not permitted(edge) or self.lengths[index] <= 0:
                continue
            u, v = str(edge["u"]), str(edge["v"])
            if u == v:
                continue
            coords = city.geom["streets"][index].coords
            self.xy[u], self.xy[v] = coords[0], coords[-1]
            for a, b, reverse in [(u, v, False), (v, u, True)]:
                if reverse and edge.get("oneway", False):
                    continue
                self.graph.add_edge(a, b, key=index, idx=index, reverse=reverse)
        self.nodes = sorted(self.xy)
        if not self.nodes:
            raise ValueError("No routable pedestrian streets in the city snapshot.")
        self.tree = cKDTree([self.xy[n] for n in self.nodes])
        self.node_id = {node: i for i, node in enumerate(self.nodes)}
        arcs = sorted(
            (self.node_id[u], self.node_id[v], i, data["reverse"])
            for u, v, i, data in self.graph.edges(keys=True, data=True)
        )
        arc_rows, arc_cols, edges, _ = zip(*arcs)
        rows, cols = np.asarray(arc_rows), np.asarray(arc_cols)
        self.arc_edge = np.asarray(edges)
        self.group = np.r_[
            0, 1 + np.flatnonzero((np.diff(rows) != 0) | (np.diff(cols) != 0))
        ]
        self.columns = cols[self.group].astype(np.int32)
        count = np.bincount(rows[self.group], minlength=len(self.nodes))
        self.pointers = np.r_[0, count.cumsum()].astype(np.int32)

    def nearest(self, pt, max_m=None):
        distance, index = self.tree.query(pt)
        if max_m is not None and distance > max_m:
            raise ValueError(
                f"The selected point is {distance:.0f} m from the nearest street. Select a point within {max_m} m of the network."
            )
        return self.nodes[index]

    def make_costs(self, plan):
        quality = np.empty(len(self.city.edges))
        path_cost = np.empty(len(self.city.edges))
        for i, edge in enumerate(self.city.edges):
            road, park = (
                edge.get("highway", ""),
                edge.get("park_fraction", float(bool(edge.get("park")))),
            )
            q = (
                0.15
                if road in PREFER
                else (0.8 if road.startswith(("primary", "secondary")) else 0.45)
            )
            quality[i] = (q + (1 - park) * 0.4) if plan.prefer_parks else q
            blocked = (plan.avoid_stairs and road == "steps") or (
                plan.avoid_unpaved and edge.get("surface") in UNPAVED
            )
            path_cost[i] = (
                math.inf
                if blocked
                else self.lengths[i] * (1 + 0.30 * plan.weights.quality * quality[i])
            )
        return quality, path_cost

    def candidates(self, plan, start, end, quality, costs, check):
        target = plan.distance_km * 1000
        sx, sy = self.xy[start]
        xy = self.xy
        # The immutable NetworkX topology is indexed as CSR. Dijkstra's
        # compiled relaxation loop keeps each waypoint trial inexpensive.
        n = len(self.nodes)
        start_tree = None

        def connect(a, b, used):
            nonlocal start_tree
            weights = costs
            if used:
                weights = costs.copy()
                weights[list(used)] *= 3.2 if plan.minimize_repeats else 1.5
            if a == start and not used and start_tree is not None:
                parents = start_tree
            else:
                # Choose the cheapest permitted parallel arc for each node pair.
                data = np.minimum.reduceat(weights[self.arc_edge], self.group)
                graph = csr_matrix((data, self.columns, self.pointers), shape=(n, n))
                _, parents = dijkstra(
                    graph, indices=self.node_id[a], return_predecessors=True
                )
                if a == start and not used:
                    start_tree = parents
            tail = self.node_id[b]
            destination = self.node_id[a]
            leg = []
            while tail != destination:
                head = parents[tail]
                if head < 0:
                    raise nx.NetworkXNoPath
                records = self.graph[self.nodes[head]][self.nodes[tail]]
                i = min(records, key=lambda k: weights[k])
                leg.append((i, records[i]["reverse"]))
                tail = head
            return leg[::-1]

        found = {}

        def build(stops):
            check()
            if len(set(stops[:-1])) < len(stops) - 1:
                return None
            path, visited = [], set()
            try:
                for a, b in itertools.pairwise(stops):
                    leg = connect(a, b, visited)
                    path.extend(leg)
                    visited.update(i for i, _ in leg)
            except nx.NetworkXNoPath:
                return None
            if not path:
                return None
            identity = tuple(path)
            if identity in found:
                return found[identity]
            length = sum(self.lengths[i] for i, _ in path)
            repeat = max(0, 1 - sum(self.lengths[i] for i in visited) / length)
            parks = (
                sum(
                    self.lengths[i]
                    * self.city.edges[i].get(
                        "park_fraction", float(bool(self.city.edges[i].get("park")))
                    )
                    for i, _ in path
                )
                / length
            )
            road_cost = sum(self.lengths[i] * quality[i] for i, _ in path) / length
            gain = loss = 0.0
            known = True
            for i, rev in path:
                e = self.city.edges[i]
                a, b = e.get("elevation_start_m"), e.get("elevation_end_m")
                if a is None or b is None:
                    known = False
                    break
                diff = (a - b) if rev else (b - a)
                gain += max(diff, 0)
                loss += max(-diff, 0)
            gain_penalty = gain / max(length, 1) * 12 if known else 0
            rank = (
                abs(length / target - 1) * plan.weights.distance * 2
                + repeat * (2 if plan.minimize_repeats else 0.15)
                + road_cost * plan.weights.quality * 0.22
                + gain_penalty * plan.weights.elevation
            )
            result = Candidate(
                path,
                float(length),
                float(repeat),
                float(road_cost),
                gain if known else None,
                loss if known else None,
                float(parks),
                visited,
                rank,
            )
            found[identity] = result
            return result

        if end is not None:
            build([start, end])
            ex, ey = xy[end]
            chord = math.dist(xy[start], xy[end])
            theta = math.atan2(ey - sy, ex - sx) + math.pi / 2
            bulge = math.sqrt(max(0, (target / 2.5) ** 2 - (chord / 2) ** 2))
            for side in (-1, 1):
                for factor in (0.3, 0.65, 1, 1.25):
                    bias = max(0.12 * chord, bulge) * factor * side
                    mid = self.nearest(
                        (
                            (sx + ex) / 2 + bias * math.cos(theta),
                            (sy + ey) / 2 + bias * math.sin(theta),
                        )
                    )
                    build([start, mid, end])
        else:
            # Squares with one corner at the start. Adjust scale using measured graph distance.
            for orientation in range(16):
                theta = orientation * math.tau / 16
                radius = target / 4.8
                for _ in range(3):
                    ux, uy = math.cos(theta) * radius, math.sin(theta) * radius
                    vx, vy = -uy, ux
                    waypoints = [
                        self.nearest((sx + ux, sy + uy)),
                        self.nearest((sx + ux + vx, sy + uy + vy)),
                        self.nearest((sx + vx, sy + vy)),
                    ]
                    result = build([start, *waypoints, start])
                    if (
                        result
                        and abs(result.length / target - 1) < plan.tolerance * 0.65
                    ):
                        break
                    radius *= (
                        min(1.45, max(0.65, target / result.length)) if result else 0.78
                    )
        return list(found.values())

    def describe(self, candidate, plan, departure, check):
        elapsed_m = shade_m = sun_m = dark_m = unknown_m = 0.0
        segments, coords = [], []
        for index, (i, reverse) in enumerate(candidate.path):
            if index % 8 == 0:
                check()
            edge = self.city.edges[i]
            epoch = departure + elapsed_m / 1000 * plan.pace_min_km * 60
            shade, sun, night = self.city.exposure(i, epoch)
            length = float(self.lengths[i])
            if shade is None:
                unknown_m += length
            elif night:
                dark_m += length
            else:
                shade_m += length * shade
                sun_m += length * sun
            points = (
                edge["geometry"]["coordinates"][::-1]
                if reverse
                else edge["geometry"]["coordinates"]
            )
            a, b = edge.get("elevation_start_m"), edge.get("elevation_end_m")
            if reverse:
                a, b = b, a
            segments.append(
                {
                    "edge_id": str(edge["id"]),
                    "name": edge.get("name") or "",
                    "geometry": {"type": "LineString", "coordinates": points},
                    "length_m": length,
                    "start_m": elapsed_m,
                    "end_m": elapsed_m + length,
                    "arrival": datetime.fromtimestamp(epoch, UTC).isoformat(),
                    "elevation_start_m": a,
                    "elevation_end_m": b,
                    "shade": shade,
                    "sun": sun,
                    "night": night,
                    "park": bool(edge.get("park")),
                    "surface": edge.get("surface"),
                }
            )
            coords.extend(points[1:] if coords else points)
            elapsed_m += length
        factor = 100 / elapsed_m
        stats = {
            "distance_m": elapsed_m,
            "duration_s": elapsed_m * plan.pace_min_km * 0.06,
            "shade_pct": shade_m * factor,
            "sun_pct": sun_m * factor,
            "unknown_pct": unknown_m * factor,
            "night_pct": dark_m * factor,
            "sun_s": sun_m * plan.pace_min_km * 0.06,
            "shade_s": shade_m * plan.pace_min_km * 0.06,
            "gain_m": candidate.gain,
            "loss_m": candidate.loss,
            "park_pct": candidate.park * 100,
            "repeat_pct": candidate.repeat * 100,
        }
        warnings = []
        if abs(elapsed_m / (plan.distance_km * 1000) - 1) > plan.tolerance:
            warnings.append(
                f"The closest candidate for this alternative is outside the ±{plan.tolerance * 100:g}% distance tolerance."
            )
        if candidate.gain is None:
            warnings.append(
                "Elevation coverage is incomplete. Gain and loss are unavailable."
            )
        if plan.max_gain_m is not None and (
            candidate.gain is None or candidate.gain > plan.max_gain_m
        ):
            warnings.append(
                "The elevation gain limit could not be verified."
                if candidate.gain is None
                else "The requested elevation gain limit was relaxed."
            )
        if unknown_m:
            warnings.append(
                "Part of the route may be shadowed by buildings outside the footprint extract."
            )
        if dark_m:
            warnings.append(
                "Part or all of this run is after sunset or before sunrise."
            )
        signature = str(
            (
                self.city.raw["id"],
                [(s["edge_id"], rev) for s, (_, rev) in zip(segments, candidate.path)],
                departure,
                plan.pace_min_km,
            )
        ).encode()
        return {
            "id": blake2b(signature, digest_size=10).hexdigest(),
            "elevation_reliable": bool(self.city.raw.get("elevation_reliable", False)),
            "elevation_source": self.city.raw.get("elevation_source"),
            "name": "",
            "geometry": {"type": "LineString", "coordinates": coords},
            "segments": segments,
            "stats": stats,
            "warnings": warnings,
        }

    def plan(self, plan: Plan, check: Check = noop):
        epoch = instant(plan.departure, self.city.zone).timestamp()

        def snap(point):
            w, s, e, n = self.city.raw["bounds"]
            if not w <= point[0] <= e or not s <= point[1] <= n:
                raise ValueError(
                    "The selected point is outside the downloaded routing area."
                )
            return self.nearest(self.city.forward.transform(*point), 350)

        start = snap(plan.start)
        end = snap(plan.destination) if plan.destination is not None else None
        if start == end:
            raise ValueError("Choose a destination on a different street junction.")
        quality, costs = self.make_costs(plan)
        candidates = self.candidates(plan, start, end, quality, costs, check)
        if not candidates:
            raise ValueError(
                "No connected route through the selected points meets the pedestrian filters."
            )
        viable = [
            c
            for c in candidates
            if plan.max_gain_m is None
            or (c.gain is not None and c.gain <= plan.max_gain_m)
        ]
        pool = viable or candidates
        target = plan.distance_km * 1000
        within = [c for c in pool if abs(c.length / target - 1) <= plan.tolerance]
        pool = within or pool
        pool.sort(key=lambda c: c.rank)
        shortlist: list[Candidate] = []
        for c in pool:
            if all(
                len(c.visited & other.visited) / len(c.visited | other.visited) < 0.90
                for other in shortlist
            ):
                shortlist.append(c)
            if len(shortlist) >= 10:
                break
        results = [(c, self.describe(c, plan, epoch, check)) for c in shortlist]
        chosen = []
        for label in ("Best match", "Balanced route", "Running quality"):
            if not results:
                break

            def score(item, label=label):
                c, route = item
                s = route["stats"]
                sunlight = (
                    exposure_penalty(
                        plan.mode, s["shade_pct"] / 100, s["sun_pct"] / 100
                    )
                    + s["unknown_pct"] / 100 * 0.55
                )
                if label == "Running quality":
                    return c.rank + c.quality * 1.2
                if label == "Balanced route":
                    return c.rank + 0.65 * sunlight * plan.weights.sunlight
                return c.rank + 2.0 * sunlight * plan.weights.sunlight

            c, route = min(results, key=score)
            route["name"] = label
            chosen.append(route)
            results = [
                (other, r)
                for other, r in results
                if len(other.visited & c.visited) / len(other.visited | c.visited)
                <= 0.85
            ]
        return {
            "routes": chosen,
            "warnings": []
            if len(chosen) == 3
            else ["Fewer than three distinct paths met the available constraints."],
            "candidate_count": len(candidates),
        }
