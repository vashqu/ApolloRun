import type { Activity } from "./storage";
import type { Coordinate } from "./gps";
import type { Route } from "./types";

interface TrackPoint {
  point: Coordinate;
  elevation?: number | null;
  time?: number;
}
const escape = (s: string) =>
  s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(
    /[<>&"']/g,
    (c) =>
      ({
        "<": "&lt;",
        ">": "&gt;",
        "&": "&amp;",
        '"': "&quot;",
        "'": "&apos;",
      })[c]!,
  );
function gpx(name: string, description: string, segments: TrackPoint[][]) {
  const content = segments
    .filter((s) => s.length)
    .map(
      (segment) =>
        "<trkseg>" +
        segment
          .map(({ point, elevation, time }) => {
            const [lon, lat] = point;
            if (
              !Number.isFinite(lon) ||
              !Number.isFinite(lat) ||
              Math.abs(lat) > 90 ||
              lon < -180 ||
              lon >= 180
            ) {
              throw new Error(
                "This track contains an invalid WGS84 coordinate.",
              );
            }
            return (
              '<trkpt lat="' +
              lat.toFixed(8) +
              '" lon="' +
              lon.toFixed(8) +
              '">' +
              (elevation != null && Number.isFinite(elevation)
                ? "<ele>" + elevation.toFixed(2) + "</ele>"
                : "") +
              (time === undefined
                ? ""
                : "<time>" + new Date(time).toISOString() + "</time>") +
              "</trkpt>"
            );
          })
          .join("\n") +
        "</trkseg>",
    )
    .join("\n");
  if (!content)
    throw new Error("This run has no recorded GPS points to export.");
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<gpx xmlns="http://www.topografix.com/GPX/1/1" version="1.1" creator="ApolloRun">\n' +
    "<metadata><name>" +
    escape(name) +
    "</name><desc>" +
    escape(description) +
    "</desc></metadata>\n" +
    "<trk><name>" +
    escape(name) +
    "</name><type>running</type>\n" +
    content +
    "\n</trk>\n</gpx>"
  );
}
export function routeGpx(route: Route) {
  const elevations = new Map<string, number | null>();
  function add(p: Coordinate | undefined, value: number | null) {
    if (!p || value === null || !Number.isFinite(value)) return;
    const key = p.join(",");
    if (!elevations.has(key)) elevations.set(key, value);
    else if (elevations.get(key) !== value) elevations.set(key, null);
  }
  for (const s of route.elevation_reliable ? route.segments : []) {
    const points = s.geometry.coordinates;
    add(points[0], s.elevation_start_m);
    add(points[points.length - 1], s.elevation_end_m);
  }
  const points = route.geometry.coordinates.map((point) => ({
    point,
    elevation: elevations.get(point.join(",")),
  }));
  return gpx(
    route.course_name ?? route.name,
    "Planned pedestrian running course from ApolloRun. Map data © OpenStreetMap contributors. Only trusted elevations are included.",
    [points],
  );
}
export function activityGpx(a: Activity) {
  return gpx(a.meta.name, "GPS activity recorded with ApolloRun.", a.track);
}
function download(name: string, xml: string) {
  const url = URL.createObjectURL(
    new Blob([xml], { type: "application/gpx+xml" }),
  );
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download =
    (name.replace(/[^\p{L}\p{N} ._-]+/gu, "").trim() || "ApolloRun") + ".gpx";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}
export function exportRoute(route: Route) {
  download(route.course_name ?? route.name, routeGpx(route));
}
export function exportActivity(a: Activity) {
  download(a.meta.name, activityGpx(a));
}
