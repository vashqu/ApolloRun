import { describe, expect, it } from "vitest";
import {
  assessFix,
  currentPace,
  distance,
  instruction,
  matchRoute,
  routeLegs,
} from "./gps";
import type { Coordinate, Fix, Match } from "./gps";
import type { Route, Segment } from "./types";

function at(x: number, time: number, accuracy = 5): Fix {
  return { point: [x / 111195, 0], accuracy, time, elevation: null };
}
const initial: Match = {
  progressM: 0,
  segment: 0,
  offRoute: false,
  confident: false,
};
function segment(
  a: Coordinate,
  b: Coordinate,
  start_m: number,
  end_m: number,
  name: string,
): Segment {
  return {
    edge_id: name,
    name,
    length_m: end_m - start_m,
    start_m,
    end_m,
    geometry: { type: "LineString", coordinates: [a, b] },
    arrival: "",
    shade: null,
    sun: null,
    elevation_start_m: null,
    elevation_end_m: null,
    park: false,
  };
}
const s1 = segment([0, 0], [0.001, 0], 0, 111.195, "East");
const s2 = segment([0.001, 0], [0.001, 0.001], 111.195, 222.39, "North");
const course = { segments: [s1, s2], stats: { distance_m: 222.39 } } as Route;
describe("foreground GPS acceptance and matching", () => {
  it("filters bad accuracy, stale coordinates, jumps and stationary drift", () => {
    const start = at(0, 0);
    expect(assessFix(at(0, 1, 70), undefined)).toBe("inaccurate");
    expect(assessFix(at(5, 0), start)).toBe("stale");
    expect(assessFix(at(0, 0), undefined, 30000)).toBe("inaccurate");
    expect(assessFix(at(3, 2500), start)).toBe("drift");
    expect(assessFix(at(150, 1000), start)).toBe("jump");
    expect(assessFix(at(12, 3000), start)).toBe("move");
    expect(assessFix(at(180, 60000), start)).toBe("gap");
  });
  it("uses a short pace window and clears a stale pace", () => {
    const fixes = [at(0, 0), at(10, 3000), at(20, 6000)];
    expect(currentPace(fixes, 6000)).toBeCloseTo(300, 1);
    expect(currentPace(fixes, 30000)).toBeNull();
  });
  it("reports progress and approaching turns without snapping the GPS track", () => {
    const legs = routeLegs(course);
    const fix = at(31, 5000),
      prior = [...fix.point];
    const match = matchRoute(fix, legs, initial, 31);
    expect(match.progressM).toBeCloseTo(31, 2);
    expect(match.confident).toBe(true);
    expect(instruction(course, match)).toBe("Turn left onto North in 80 m");
    expect(fix.point).toEqual(prior);
    const outside = matchRoute(
      { ...fix, point: [0.001, 0.002] },
      legs,
      match,
      5,
    );
    expect(outside.offRoute).toBe(true);
    expect(outside.progressM).toEqual(match.progressM);
  });
  it("does not jump to the finish or parallel return street of a loop", () => {
    const returning = segment(
      [0.001, 0.00004],
      [0, 0.00004],
      800,
      911.195,
      "Parallel",
    );
    const nearby = { ...course, segments: [s1, returning] };
    const fix = { ...at(5, 1000), point: [0, 0.00004] as Coordinate };
    const result = matchRoute(fix, routeLegs(nearby), initial, 0);
    expect(result.segment).toBe(0);
    expect(result.progressM).toBe(0);
    expect(distance(fix.point, [0, 0])).toBeCloseTo(4.448, 2);
  });
});
