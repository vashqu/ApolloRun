"""ApolloRun public, read-only geospatial API. Route planning is stateless."""

import asyncio
import math
import os
from contextlib import asynccontextmanager
from datetime import UTC, date, datetime, timedelta
from functools import lru_cache
from pathlib import Path
from threading import Event
from zoneinfo import ZoneInfo

import pandas as pd
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse
from pvlib.solarposition import spa_python

from .city import City, ShadowBudgetExceeded
from .routing import Plan, Router
from .solar import angles, events, instant


@asynccontextmanager
async def lifespan(app: FastAPI):
    from .data import load_city

    city = await asyncio.to_thread(lambda: City(load_city()))
    app.state.city = city
    app.state.router = Router(city)
    app.state.work = asyncio.Semaphore(
        max(1, min(8, int(os.getenv("APOLLORUN_WORKERS", "2"))))
    )
    # Map geometry and route generation have independent bounded queues.
    app.state.route_work = asyncio.Semaphore(1)
    yield


app = FastAPI(title="ApolloRun", version="1.0", lifespan=lifespan)
app.add_middleware(GZipMiddleware, minimum_size=2048, compresslevel=4)


def parse_bounds(value: str):
    try:
        bounds = [float(v) for v in value.split(",")]
        w, s, e, n = bounds
        if not all(math.isfinite(v) for v in bounds) or not (
            -180 <= w < e <= 180 and -85 <= s < n <= 85
        ):
            raise ValueError
    except ValueError as exc:
        raise HTTPException(
            422, "Use bbox=west,south,east,north in longitude/latitude."
        ) from exc
    if e - w > 3 or n - s > 3:
        raise HTTPException(422, "Zoom in to the mapped region.")
    return bounds


def parse_epoch(value: str, city):
    try:
        return int(instant(value, city.zone).timestamp())
    except (ValueError, OverflowError) as exc:
        raise HTTPException(422, str(exc)) from exc


class Disconnected(Exception):
    pass


async def compute(req, work, *, route=False):
    semaphore = req.app.state.route_work if route else req.app.state.work
    try:
        await asyncio.wait_for(semaphore.acquire(), timeout=0.25)
    except TimeoutError as exc:
        raise HTTPException(
            429, "Map engine is busy. Retry shortly.", headers={"Retry-After": "1"}
        ) from exc
    cancelled = Event()

    def check():
        if cancelled.is_set():
            raise Disconnected()

    task = asyncio.create_task(asyncio.to_thread(work, check))
    try:
        while not task.done():
            await asyncio.wait([task], timeout=0.15)
            if not task.done() and await req.is_disconnected():
                cancelled.set()
        return task.result()
    except Disconnected as exc:
        raise HTTPException(499, "Client disconnected.") from exc
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    finally:
        cancelled.set()
        if task.done():
            semaphore.release()
        else:
            # Keep the concurrency slot until the abandoned thread exits.
            task.add_done_callback(
                lambda t: (
                    t.exception() if not t.cancelled() else None,
                    semaphore.release(),
                )
            )


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.get("/api/city")
def manifest(req: Request):
    city = req.app.state.city
    result = dict(city.manifest())
    if overview_path(req).is_file():
        result["context_url"] = (
            f"/api/context?revision={city.raw.get('input_sha256', {}).get('pbf', city.raw['id'])}"
        )
    return result


def overview_path(req: Request) -> Path:
    from .data import snapshot_path

    return snapshot_path().parent / f"{req.app.state.city.raw['id']}-context.geojson"


@app.get("/api/context")
def overview(req: Request):
    path = overview_path(req)
    if not path.is_file():
        raise HTTPException(404, "The active snapshot uses the bundled overview.")
    return FileResponse(path, media_type="application/geo+json")


@app.get("/api/data")
def data_file():
    from .data import snapshot_path

    path = snapshot_path()
    return FileResponse(path, media_type="application/gzip", filename=path.name)


@app.get("/api/credits")
def credits():
    return FileResponse(
        Path(__file__).resolve().parents[1] / "docs" / "DATA_SOURCES.md",
        media_type="text/plain; charset=utf-8",
    )


@app.get("/api/map")
async def map_view(req: Request, bbox: str):
    bounds = parse_bounds(bbox)
    return await compute(req, lambda check: req.app.state.city.viewport(bounds, check))


@lru_cache(maxsize=96)
def daylight(day, zone, lon, lat):
    tz = ZoneInfo(zone)
    midnight = datetime(day.year, day.month, day.day, tzinfo=tz)
    following = datetime.combine(day + timedelta(days=1), datetime.min.time(), tz)
    times = pd.date_range(midnight, following, freq="30min", inclusive="left")
    elevations = spa_python(times, lat, lon, delta_t=None).elevation
    return {
        "samples": [
            {
                "time": t.strftime("%H:%M"),
                "at": t.isoformat(),
                "elevation": round(float(e), 4),
            }
            for t, e in elevations.items()
        ]
    }


@app.get("/api/daylight")
def day_curve(req: Request, date: date):
    city = req.app.state.city
    return daylight(date, city.zone, *city.center)


@app.get("/api/shadows")
async def shadows(req: Request, bbox: str, at: str):
    bounds = parse_bounds(bbox)
    city = req.app.state.city
    epoch = parse_epoch(at, city)
    bucket = city.bucket(epoch)

    def calculate(check):
        az, el = angles(bucket, city.center[1], city.center[0])
        moment = datetime.fromtimestamp(bucket, UTC).astimezone(ZoneInfo(city.zone))
        # Solar controls stay available even when the view is too wide for shadow polygons.
        sun = {
            "azimuth": az,
            "elevation": el,
            "night": el <= 0,
            **events(moment.date(), city.center[1], city.center[0], city.zone),
        }
        display_limited = False
        try:
            polygons, uncertain = city.shadows(bounds, bucket, check)
        except ShadowBudgetExceeded:
            polygons = {"type": "FeatureCollection", "features": []}
            uncertain, display_limited = False, True
        return {
            "shadows": polygons,
            "solar": sun,
            "at": moment.isoformat(),
            "coverage_uncertain": uncertain,
            "display_limited": display_limited,
        }

    return await compute(req, calculate)


@app.post("/api/routes")
async def routes(req: Request, plan: Plan):
    return await compute(
        req, lambda check: req.app.state.router.plan(plan, check), route=True
    )


@app.get("/api/exposure")
async def planned_exposure(
    req: Request, edge_id: str = Query(max_length=160), at: str = Query(max_length=80)
):
    city = req.app.state.city
    if edge_id not in city.by_id:
        raise HTTPException(
            404, "The planned street is missing from the current dataset."
        )
    epoch = parse_epoch(at, city)

    def calculate(check):
        shade, sun, night = city.exposure(city.by_id[edge_id], epoch)
        return {
            "shade": shade,
            "sun": sun,
            "night": night,
            "at": datetime.fromtimestamp(city.bucket(epoch), UTC).isoformat(),
        }

    return await compute(req, calculate)
