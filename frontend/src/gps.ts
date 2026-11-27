import type { Route } from "./types";

export type Coordinate = [number, number];
export interface Fix {
  point: Coordinate;
  time: number;
  accuracy: number;
  elevation: number | null;
}
export interface Match {
  progressM: number;
  segment: number;
  offRoute: boolean;
  confident: boolean;
}

const radians = Math.PI / 180;
export function distance(a: Coordinate, b: Coordinate) {
  const h =
    Math.sin(((b[1] - a[1]) * radians) / 2) ** 2 +
    Math.cos(a[1] * radians) *
      Math.cos(b[1] * radians) *
      Math.sin(((b[0] - a[0]) * radians) / 2) ** 2;
  return 12742017.6 * Math.asin(Math.sqrt(Math.min(1, h)));
}

export function toFix(p: GeolocationPosition): Fix {
  const { longitude, latitude, accuracy, altitude, altitudeAccuracy } =
    p.coords;
  return {
    point: [longitude, latitude],
    time: p.timestamp,
    accuracy,
    elevation:
      altitude !== null &&
      Number.isFinite(altitude) &&
      altitudeAccuracy !== null &&
      altitudeAccuracy <= 20
        ? altitude
        : null,
  };
}

export function assessFix(
  point: Fix,
  previous: Fix | undefined,
  now = point.time,
) {
  const [lon, lat] = point.point;
  if (
    ![lon, lat, point.accuracy, point.time].every(Number.isFinite) ||
    Math.abs(lon) > 180 ||
    Math.abs(lat) > 90 ||
    point.accuracy <= 0 ||
    point.accuracy > 35 ||
    point.time > now + 3000 ||
    now - point.time > 20000
  )
    return "inaccurate";
  if (!previous) return "first";
  const dt = (point.time - previous.time) / 1000;
  if (dt <= 0) return "stale";
  if (dt > 35) return "gap";
  const meters = distance(previous.point, point.point);
  if (
    meters < Math.max(4, 0.65 * Math.hypot(previous.accuracy, point.accuracy))
  )
    return "drift";
  if (meters > dt * 9 + Math.min(8, (previous.accuracy + point.accuracy) / 2))
    return "jump";
  return "move";
}

export function currentPace(fixes: Fix[], now: number) {
  if (!fixes.length || now - fixes[fixes.length - 1].time > 18000) return null;
  let meters = 0;
  let i = fixes.length - 1;
  while (i > 0 && fixes[fixes.length - 1].time - fixes[i - 1].time <= 35000) {
    meters += distance(fixes[i].point, fixes[i - 1].point);
    i--;
  }
  return meters >= 12
    ? (fixes[fixes.length - 1].time - fixes[i].time) / meters
    : null;
}

interface Leg {
  a: Coordinate;
  b: Coordinate;
  start: number;
  length: number;
  segment: number;
}
export function routeLegs(route: Route): Leg[] {
  return route.segments.flatMap((s, segment) => {
    let along = 0;
    const legs = s.geometry.coordinates.slice(1).map((b, i) => {
      const a = s.geometry.coordinates[i];
      const length = distance(a, b);
      const leg = { a, b, start: along, length, segment };
      along += length;
      return leg;
    });
    const scale = along ? (s.end_m - s.start_m) / along : 0;
    return legs.map((l) => ({
      ...l,
      start: s.start_m + l.start * scale,
      length: l.length * scale,
    }));
  });
}

function projection(p: Coordinate, l: Leg) {
  const x = 111195 * Math.cos(p[1] * radians);
  const ax = (l.a[0] - p[0]) * x,
    ay = (l.a[1] - p[1]) * 111195;
  const dx = (l.b[0] - l.a[0]) * x,
    dy = (l.b[1] - l.a[1]) * 111195;
  const f = Math.max(
    0,
    Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)),
  );
  return {
    error: Math.hypot(ax + f * dx, ay + f * dy),
    progressM: l.start + f * l.length,
    segment: l.segment,
  };
}

export function matchRoute(
  fix: Fix,
  legs: Leg[],
  previous: Match,
  traveled: number,
): Match {
  const corridor = Math.max(20, fix.accuracy * 1.5);
  const advance = Math.max(45, traveled * 1.7 + fix.accuracy);
  let nearest = Infinity;
  const candidates = [];
  for (const leg of legs) {
    const projected = projection(fix.point, leg);
    nearest = Math.min(nearest, projected.error);
    if (
      projected.error > corridor ||
      projected.progressM < previous.progressM - 20 ||
      projected.progressM > previous.progressM + advance
    )
      continue;
    candidates.push({
      ...projected,
      score:
        projected.error +
        Math.abs(projected.progressM - previous.progressM - traveled) * 0.15,
    });
  }
  candidates.sort((a, b) => a.score - b.score);
  const best = candidates[0];
  const ambiguous =
    best &&
    candidates.some(
      (c) =>
        Math.abs(c.progressM - best.progressM) > 25 &&
        c.score - best.score < Math.max(3, fix.accuracy * 0.4),
    );
  if (!best || ambiguous)
    return { ...previous, confident: false, offRoute: nearest > corridor };
  return {
    progressM: Math.max(previous.progressM, best.progressM),
    segment: best.segment,
    confident: true,
    offRoute: false,
  };
}

function heading(a: Coordinate, b: Coordinate) {
  return (
    Math.atan2((b[0] - a[0]) * Math.cos(a[1] * radians), b[1] - a[1]) / radians
  );
}

export function instruction(route: Route, match: Match) {
  if (match.offRoute) return "Return to the planned route";
  if (!match.confident) return "Approach the planned course";
  for (let i = match.segment + 1; i < route.segments.length; i++) {
    const prev = route.segments[i - 1],
      next = route.segments[i];
    const p = prev.geometry.coordinates,
      n = next.geometry.coordinates;
    if (p.length < 2 || n.length < 2) continue;
    const angle =
      ((heading(n[0], n[1]) - heading(p[p.length - 2], p[p.length - 1]) + 540) %
        360) -
      180;
    if (Math.abs(angle) < 35 && next.name === prev.name) continue;
    const turn =
      Math.abs(angle) > 150
        ? "Turn back"
        : Math.abs(angle) < 35
          ? "Continue"
          : angle > 0
            ? "Turn right"
            : "Turn left";
    return (
      turn +
      (next.name ? " onto " + next.name : "") +
      " in " +
      Math.max(0, Math.round(next.start_m - match.progressM)) +
      " m"
    );
  }
  return (
    "Finish in " +
    Math.max(0, Math.round(route.stats.distance_m - match.progressM)) +
    " m"
  );
}
