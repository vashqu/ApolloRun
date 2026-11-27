import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";
import { activityGpx, routeGpx } from "./gpx";
import { distance } from "./gps";
import type { Activity } from "./storage";
import type { Coord, Route } from "./types";

const coords: Coord[] = [
  [23.735, 37.976],
  [23.7356, 37.9764],
  [23.737, 37.977],
  [23.735, 37.976],
];
const geometry = { type: "LineString" as const, coordinates: coords };
const route = {
  elevation_reliable: true,
  name: "A < B & C",
  geometry,
  segments: [{ geometry, elevation_start_m: 89, elevation_end_m: 89 }],
} as Route;
const start = Date.parse("2026-01-02T07:00:00Z");
const activity = {
  meta: { name: route.name },
  track: [
    coords
      .slice(0, 2)
      .map((point, n) => ({ point, elevation: 51, time: start + n * 4000 })),
    [{ point: coords[3], elevation: null, time: start + 300000 }],
  ],
} as Activity;

it("preserves course coordinate order, continuity, route length and available elevations", () => {
  const xml = routeGpx(route);
  expect(xml).toContain("A &lt; B &amp; C");
  const parsed: Coord[] = [
    ...xml.matchAll(/<trkpt lat="([^"]+)" lon="([^"]+)">/g),
  ].map((m) => [+m[2], +m[1]]);
  expect(parsed).toEqual(coords);
  expect(xml.match(/<ele>/g)).toHaveLength(2);
  const length = (points: Coord[]) =>
    points.slice(1).reduce((m, p, i) => m + distance(p, points[i]), 0);
  expect(length(parsed)).toBeCloseTo(length(coords), 4);
  expect(xml).not.toContain("<time>");
});
it("exports GPS datetimes and keeps gaps between segments", () => {
  const xml = activityGpx(activity);
  expect(xml.match(/<trkseg>/g)).toHaveLength(2);
  expect(xml.match(/<time>/g)).toHaveLength(3);
  expect(xml).toContain("2026-01-02T07:05:00.000Z");
  expect(xml.match(/<ele>/g)).toHaveLength(2);
  expect(() => activityGpx({ ...activity, track: [] })).toThrow(
    "no recorded GPS",
  );
});
it.skipIf(!process.env.GPX_SCHEMA)(
  "validates both outputs against the official GPX 1.1 XML schema",
  () => {
    for (const xml of [routeGpx(route), activityGpx(activity)]) {
      const result = spawnSync(
        "xmllint",
        ["--nonet", "--noout", "--schema", process.env.GPX_SCHEMA!, "-"],
        { input: xml, encoding: "utf8" },
      );
      expect(result.status, result.stderr).toBe(0);
    }
  },
);

it("omits unverified surface-model heights from a planned course", () => {
  const xml = routeGpx({
    ...route,
    elevation_reliable: false,
    course_name: "Athens 5 km",
  });
  expect(xml).not.toContain("<ele>");
  expect(xml).toContain("<name>Athens 5 km</name>");
});
