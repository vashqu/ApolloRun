"""Measure actual HTTP payload sizes and round trips against a running ApolloRun API."""
import argparse
import json
from time import perf_counter
from urllib.parse import urlencode
from urllib.request import Request, urlopen


def run(base):
    def call(name, path, payload=None):
        body = None if payload is None else json.dumps(payload).encode()
        req = Request(base + path, data=body, headers={"Content-Type": "application/json"})
        started = perf_counter()
        with urlopen(req, timeout=240) as resp:
            raw = resp.read()
        print(f"{name}: {perf_counter()-started:.3f}s, {len(raw):,} uncompressed bytes", flush=True)
        return json.loads(raw)

    city = call("Manifest", "/city")
    print(city["quality"], flush=True)
    bounds = "23.7288,37.9715,23.7408,37.9795"
    call("Syntagma map", "/map?" + urlencode({"bbox": bounds}))
    at = "2026-06-21T09:00"
    shadow = "/shadows?" + urlencode({"bbox": bounds, "at": at})
    call("Shadow, first", shadow)
    call("Shadow, repeated", shadow)
    for km, mode in [(5, "shade"), (5, "sun"), (10, "shade"), (15, "shade")]:
        req = {"start":city["center"],"departure":at,"distance_km":km,"mode":mode,"pace_min_km":6,
               "weights":{"sunlight":3, "quality":1, "distance":3, "elevation":1}}
        data = call(f"{km} km {mode}", "/routes", req)
        route = data["routes"][0]
        stats = route["stats"]
        assert route["geometry"]["coordinates"][0] == route["geometry"]["coordinates"][-1]
        assert all(a["geometry"]["coordinates"][-1] == b["geometry"]["coordinates"][0]
                   for a, b in zip(route["segments"], route["segments"][1:]))
        print(f"{len(data['routes'])} alternatives; {stats['distance_m']:.0f} m, {stats['sun_pct']:.1f}% sun, "
              f"{stats['shade_pct']:.1f}% shade, {stats['unknown_pct']:.1f}% unknown, "
              f"{stats['repeat_pct']:.1f}% repeated, {len(route['segments'])} streets; {route['warnings']}", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", default="http://127.0.0.1:8000/api")
    run(parser.parse_args().base)
