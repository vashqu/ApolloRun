import { useState } from "react";
import {
  Bookmark,
  ChartNoAxesColumnIncreasing,
  Check,
  ChevronDown,
  Download,
  Footprints,
  Mountain,
  X,
} from "lucide-react";
import { clockTime, type Route, type Segment } from "./types";
import { saveRoute } from "./storage";
import { exportRoute } from "./gpx";
import { GarminHelp } from "./GarminHelp";
export function segmentText(s: Segment) {
  return s.sun === null
    ? "Exposure unknown"
    : s.sun === 0 && s.shade === 0
      ? "Nighttime"
      : Math.round(s.sun * 100) + "% direct sun";
}
export default function Analysis({
  routes,
  selected,
  setSelected,
  onClose,
  onRun,
}: {
  routes: Route[];
  selected: number;
  setSelected: (v: number) => void;
  onClose: () => void;
  onRun: () => void;
}) {
  const r = routes[selected],
    stats = r.stats,
    [saved, setSaved] = useState(""),
    [saving, setSaving] = useState(false),
    [notice, setNotice] = useState(""),
    [index, setIndex] = useState(0);
  const idx = Math.min(index, r.segments.length - 1),
    seg = r.segments[idx];
  const known = r.segments.filter((s) => s.elevation_start_m !== null);
  const heights = known.map((s) => s.elevation_start_m!),
    min = Math.min(...heights),
    max = Math.max(...heights);
  const path = known
    .map(
      (s, i) =>
        (i ? "L" : "M") +
        ((s.start_m / stats.distance_m) * 600).toFixed(2) +
        " " +
        (
          75 -
          ((s.elevation_start_m! - min) / Math.max(1, max - min)) * 65
        ).toFixed(2),
    )
    .join(" ");
  return (
    <section className="analysis">
      <div className="analysis-head">
        <button title="Close analysis" onClick={onClose}>
          <X size={18} />
        </button>
      </div>
      <h2>Compare routes</h2>
      <label className="route-select">
        <ChartNoAxesColumnIncreasing size={17} />
        <select
          aria-label="Route alternative"
          value={selected}
          onChange={(e) => {
            setSelected(Number(e.target.value));
            setIndex(0);
          }}
        >
          {routes.map((r, i) => (
            <option key={r.id} value={i}>
              {r.name} · {(r.stats.distance_m / 1000).toFixed(2)} km
            </option>
          ))}
        </select>
        <ChevronDown size={15} />
      </label>
      <div className="stats">
        {[
          ["Distance", (stats.distance_m / 1000).toFixed(2), "km"],
          ["Duration", Math.round(stats.duration_s / 60), "min"],
          [
            "Elevation gain",
            stats.gain_m === null ? "—" : Math.round(stats.gain_m),
            "m",
          ],
          [
            "Elevation loss",
            stats.loss_m === null ? "—" : Math.round(stats.loss_m),
            "m",
          ],
        ].map(([k, v, u]) => (
          <div key={k}>
            <small>{k}</small>
            <strong>
              {v} <em>{u}</em>
            </strong>
          </div>
        ))}
      </div>
      <h3>Predicted exposure</h3>
      <div className="exposure-bar">
        <i style={{ width: stats.shade_pct + "%" }} />
        <i style={{ width: stats.sun_pct + "%" }} />
      </div>
      <div className="analysis-lines">
        <span>Shade</span>
        <b>
          {stats.shade_pct.toFixed(1)}% · {Math.round(stats.shade_s / 60)} min
        </b>
        <span>Direct sun</span>
        <b>
          {stats.sun_pct.toFixed(1)}% · {Math.round(stats.sun_s / 60)} min
        </b>
        <span>Unknown exposure</span>
        <b>{stats.unknown_pct.toFixed(1)}%</b>
        {(stats.night_pct ?? 0) > 0 && (
          <>
            <span>Nighttime</span>
            <b>{stats.night_pct?.toFixed(1)}%</b>
          </>
        )}
        <span>In parks / repeated streets</span>
        <b>
          {stats.park_pct.toFixed(1)}% / {stats.repeat_pct.toFixed(1)}%
        </b>
      </div>
      <h3>
        <Mountain size={16} /> Route profile
      </h3>
      <div
        className="profile"
        onClick={(e) => {
          const b = e.currentTarget.getBoundingClientRect(),
            distance = ((e.clientX - b.left) / b.width) * stats.distance_m;
          setIndex(
            Math.max(
              0,
              r.segments.findIndex((s) => s.end_m >= distance),
            ),
          );
        }}
      >
        <svg
          viewBox="0 0 600 87"
          preserveAspectRatio="none"
          aria-label="Elevation and exposure by distance"
        >
          {path && (
            <path d={path} stroke="#63836d" fill="none" strokeWidth="2" />
          )}
          {r.segments.map((s, i) => (
            <rect
              key={i}
              x={(s.start_m / stats.distance_m) * 600}
              y="79"
              width={(s.length_m / stats.distance_m) * 600 + 0.2}
              height="8"
              fill={
                s.night
                  ? "#535779"
                  : s.sun === null
                    ? "#8b9092"
                    : `rgb(${64 + 169 * s.sun}, ${124 + 47 * s.sun}, ${185 - 154 * s.sun})`
              }
            />
          ))}
          {seg && (
            <line
              x1={(seg.start_m / stats.distance_m) * 600}
              x2={(seg.start_m / stats.distance_m) * 600}
              y1="0"
              y2="87"
              stroke="currentColor"
              strokeDasharray="3 3"
            />
          )}
        </svg>
        {!known.length && <span>Elevation unavailable</span>}
      </div>
      {seg && (
        <div className="segment-inspect">
          <label>
            Inspect segment{" "}
            <b>
              {idx + 1} / {r.segments.length}
            </b>
            <input
              aria-label="Inspect route segment"
              type="range"
              min="0"
              max={r.segments.length - 1}
              value={idx}
              onChange={(e) => setIndex(Number(e.target.value))}
            />
          </label>
          <strong>{seg.name || "Pedestrian path"}</strong>
          <p>
            {(seg.start_m / 1000).toFixed(2)} km · {clockTime(seg.arrival)} ·{" "}
            {segmentText(seg)} ·{" "}
            {seg.elevation_start_m === null
              ? "Elevation unavailable"
              : Math.round(seg.elevation_start_m) + " m elevation"}
          </p>
        </div>
      )}
      <p className="quality-warning">
        Elevation uses a smoothed 30 m surface model. Shadows use recorded,
        derived and assumed building heights. Missing footprints can
        overestimate direct sun.
      </p>
      {r.warnings.map((w) => (
        <p className="quality-warning" key={w}>
          {w}
        </p>
      ))}
      <div className="result-actions">
        <button
          disabled={saving}
          onClick={async () => {
            setSaving(true);
            try {
              await saveRoute(r);
              setSaved(r.id);
            } catch {
              setNotice("Unable to save in this browser.");
            } finally {
              setSaving(false);
            }
          }}
        >
          {saved === r.id ? <Check size={16} /> : <Bookmark size={16} />}{" "}
          {saving ? "Saving…" : saved === r.id ? "Saved" : "Save route"}
        </button>
        <button onClick={() => exportRoute(r)}>
          <Download size={16} /> Export to Garmin
        </button>
      </div>
      <GarminHelp />
      {notice && <p role="status">{notice}</p>}
      <button className="generate" onClick={onRun}>
        <Footprints size={18} /> Open run mode
      </button>
    </section>
  );
}
