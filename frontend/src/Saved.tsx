import { useCallback, useEffect, useState } from "react";
import {
  Bookmark,
  Check,
  ChevronLeft,
  Copy,
  Download,
  Footprints,
  Route as Course,
  Trash2,
} from "lucide-react";
import type { Route } from "./types";
import type { Coordinate } from "./gps";
import {
  deleteActivity,
  deleteRoute,
  duplicateActivity,
  duplicateRoute,
  listActivities,
  listRoutes,
  loadActivity,
} from "./storage";
import type { Activity, RouteRecord, RunMeta } from "./storage";
import { exportActivity, exportRoute } from "./gpx";
import { GarminHelp } from "./GarminHelp";
import { formatTime } from "./Run";
import "./fieldbook.css";

function Trace({ lines }: { lines: Coordinate[][] }) {
  let west = Infinity,
    east = -Infinity,
    south = Infinity,
    north = -Infinity;
  for (const line of lines)
    for (const [lon, lat] of line) {
      west = Math.min(west, lon);
      east = Math.max(east, lon);
      south = Math.min(south, lat);
      north = Math.max(north, lat);
    }
  if (!Number.isFinite(west)) return null;
  const cos = Math.cos(((south + north) * Math.PI) / 360);
  const scale = Math.min(
    114 / Math.max(1e-8, (east - west) * cos),
    66 / Math.max(1e-8, north - south),
  );
  const x = (n: number) => 64 + (n - (east + west) / 2) * cos * scale;
  const y = (n: number) => 40 - (n - (north + south) / 2) * scale;
  return (
    <svg
      className="field-trace"
      viewBox="0 0 128 80"
      role="img"
      aria-label="Recorded course geometry"
    >
      {lines.map((line, i) => (
        <polyline
          key={i}
          points={line
            .map(([a, b]) => x(a).toFixed(2) + "," + y(b).toFixed(2))
            .join(" ")}
        />
      ))}
      {lines[0]?.[0] && (
        <circle cx={x(lines[0][0][0])} cy={y(lines[0][0][1])} r="3" />
      )}
    </svg>
  );
}
export function Saved({
  onOpen,
  onPlan,
}: {
  onOpen: (r: Route) => void;
  onPlan?: () => void;
}) {
  const [routes, setRoutes] = useState<RouteRecord[]>([]),
    [runs, setRuns] = useState<RunMeta[]>([]);
  const [tab, setTab] = useState<"routes" | "runs">("routes");
  const [review, setReview] = useState<Activity | null>(null),
    [pending, setPending] = useState("");
  const [notice, setNotice] = useState(""),
    [loaded, setLoaded] = useState(false);
  const reload = useCallback(
    () =>
      Promise.all([listRoutes(), listActivities()])
        .then(([a, b]) => {
          setRoutes(a);
          setRuns(b);
          setLoaded(true);
        })
        .catch(() => setNotice("Your device library could not be opened.")),
    [],
  );
  useEffect(() => {
    void reload();
    window.addEventListener("apollorun-library", reload);
    return () => window.removeEventListener("apollorun-library", reload);
  }, [reload]);
  async function act(fn: () => void | Promise<void>, text: string) {
    try {
      await fn();
      setNotice(text);
      setPending("");
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Unable to update this item.");
    }
  }
  async function openRun(id: string) {
    const a = await loadActivity(id);
    if (!a) throw new Error("This activity could not be opened.");
    setReview(a);
  }
  function actions(
    id: string,
    title: string,
    copy: () => Promise<void>,
    remove: () => Promise<void>,
    download: () => void | Promise<void>,
  ) {
    return (
      <div className="field-record-actions">
        <button
          onClick={() => act(download, "GPX downloaded.")}
          aria-label={"Export " + title + " to Garmin"}
        >
          <Download size={16} />
          GPX
        </button>
        <button
          onClick={() => act(copy, "Copy saved.")}
          aria-label={"Duplicate " + title}
        >
          <Copy size={16} />
          Copy
        </button>
        {pending === id ? (
          <>
            <button onClick={() => act(remove, "Deleted from this device.")}>
              <Check size={16} />
              Delete?
            </button>
            <button onClick={() => setPending("")}>Cancel</button>
          </>
        ) : (
          <button onClick={() => setPending(id)} aria-label={"Delete " + title}>
            <Trash2 size={16} />
          </button>
        )}
      </div>
    );
  }
  const count = tab === "routes" ? routes.length : runs.length;
  return (
    <section className="field-panel" aria-label="Saved routes and runs">
      <div className="field-title">
        <h2>{review ? "Run review" : "Saved library"}</h2>
      </div>
      {review ? (
        <>
          <button className="field-text" onClick={() => setReview(null)}>
            <ChevronLeft size={16} />
            Back to library
          </button>
          <h3>{review.meta.name}</h3>
          <p className="field-sub">
            {new Date(review.meta.started).toLocaleString()}
          </p>
          <Trace lines={review.track.map((s) => s.map((p) => p.point))} />
          <div className="field-metrics">
            <div>
              <span>Recorded distance</span>
              <strong>
                {(review.meta.distanceM / 1000).toFixed(2)} <small>km</small>
              </strong>
            </div>
            <div>
              <span>Elapsed time</span>
              <strong>{formatTime(review.meta.activeMs)}</strong>
            </div>
            <div>
              <span>Track points</span>
              <strong>{review.meta.sequence}</strong>
            </div>
            <div>
              <span>GPS segments</span>
              <strong>{review.track.length}</strong>
            </div>
          </div>
          {review.track.length > 0 && (
            <button
              className="field-primary"
              onClick={() =>
                act(() => exportActivity(review), "GPX downloaded.")
              }
            >
              <Download size={16} />
              Export activity GPX
            </button>
          )}
        </>
      ) : (
        <>
          <p className="field-sub">
            Your routes and recorded activities, available offline on this
            device.
          </p>
          <div
            className="field-tabs"
            role="group"
            aria-label="Library collection"
          >
            <button
              aria-pressed={tab === "routes"}
              onClick={() => {
                setTab("routes");
                setPending("");
              }}
            >
              <Course size={16} />
              Routes <small>{routes.length}</small>
            </button>
            <button
              aria-pressed={tab === "runs"}
              onClick={() => {
                setTab("runs");
                setPending("");
              }}
            >
              <Footprints size={16} />
              Runs <small>{runs.length}</small>
            </button>
          </div>
          {loaded && !count && (
            <div className="field-empty">
              <Bookmark size={26} />
              <h3>
                {tab === "routes"
                  ? "No saved routes yet"
                  : "No recorded runs yet"}
              </h3>
              <p>
                {tab === "routes"
                  ? "Save a course from the planner to reopen it here."
                  : "Finish a run to review its GPS track and export it."}
              </p>
              {tab === "routes" && onPlan && (
                <button onClick={onPlan} className="field-secondary">
                  Plan a route
                </button>
              )}
            </div>
          )}
          {tab === "routes" &&
            routes.map(({ id, route, savedAt }) => (
              <article key={id} className="field-record">
                <button
                  className="field-record-open"
                  onClick={() => onOpen(route)}
                >
                  <Trace lines={[route.geometry.coordinates]} />
                  <span>
                    <b>{route.name}</b>
                    <small>
                      {(route.stats.distance_m / 1000).toFixed(2)} km ·{" "}
                      {new Date(savedAt).toLocaleDateString()}
                    </small>
                  </span>
                </button>
                {actions(
                  id,
                  route.name,
                  () => duplicateRoute(route),
                  () => deleteRoute(id),
                  () => exportRoute(route),
                )}
              </article>
            ))}
          {tab === "runs" &&
            runs.map((m) => (
              <article className="field-record" key={m.id}>
                <button
                  className="field-record-open"
                  onClick={() => act(() => openRun(m.id), "")}
                >
                  <Footprints size={24} />
                  <span>
                    <b>{m.name}</b>
                    <small>
                      {(m.distanceM / 1000).toFixed(2)} km ·{" "}
                      {formatTime(m.activeMs)} ·{" "}
                      {new Date(m.started).toLocaleDateString()}
                    </small>
                  </span>
                </button>
                {actions(
                  m.id,
                  m.name,
                  () => duplicateActivity(m.id),
                  () => deleteActivity(m.id),
                  async () => {
                    const a = await loadActivity(m.id);
                    if (a) exportActivity(a);
                  },
                )}
              </article>
            ))}
        </>
      )}
      {notice && (
        <p className="field-notice" role="status">
          {notice}
        </p>
      )}
      {(count > 0 || review) && <GarminHelp />}
    </section>
  );
}
export default Saved;
