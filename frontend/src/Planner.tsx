import { clockChoices } from "./civilTime";
import { useState } from "react";
import { ChevronDown, LocateFixed, MapPin, Minus, Plus, X } from "lucide-react";
import type { Coord, Mode, Settings } from "./types";
const modes = {
  shade: "Maximize shade",
  sun: "Maximize sunlight",
  balanced: "Balanced exposure",
  ignore: "Ignore sunlight",
} as const;
export function DateTime({
  s,
  update,
}: {
  s: Settings;
  update: (v: Partial<Settings>) => void;
}) {
  const choices = clockChoices(s.date, s.time);
  return (
    <div className="date-time">
      <label>
        <span>Date</span>
        <input
          aria-label="Departure date"
          type="date"
          value={s.date}
          required
          onChange={(e) => e.target.value && update({ date: e.target.value })}
        />
      </label>
      <label>
        <span>Time</span>
        <input
          aria-label="Departure time"
          type="time"
          value={s.time}
          required
          onChange={(e) => e.target.value && update({ time: e.target.value })}
        />
      </label>
      {choices.length === 0 && (
        <p className="civil-note" role="status">
          This hour is skipped by the Athens clock change. Select another time.
        </p>
      )}
      {choices.length > 1 && (
        <label className="civil-note">
          Repeated hour
          <select
            aria-label="Repeated hour"
            value={s.fold ?? 0}
            onChange={(e) => update({ fold: Number(e.target.value) })}
          >
            {choices.map((c, i) => (
              <option key={c.at} value={i}>
                {i ? "Second" : "First"} occurrence · UTC{c.offset}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}
interface Props {
  s: Settings;
  update: (v: Partial<Settings>) => void;
  pick: string | null;
  onPick: (s: string | null) => void;
  onGenerate: () => void;
  busy: boolean;
  message: string;
  onError: (s: string) => void;
  hasRoute: boolean;
}
export default function Planner({
  s,
  update,
  pick,
  onPick,
  onGenerate,
  busy,
  message,
  onError,
  hasRoute,
}: Props) {
  const [advanced, setAdvanced] = useState(false),
    [custom, setCustom] = useState(false);
  function locate() {
    if (!navigator.geolocation) {
      onError("Location access is unavailable. Select your start on the map.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const start: Coord = [coords.longitude, coords.latitude];
        update({ start, startName: "Current location" });
        onPick(null);
      },
      (e) => onError(e.message),
      { enableHighAccuracy: true, timeout: 15000 },
    );
  }
  return (
    <>
      <div className="pane-body">
        <h1>Route planner</h1>
        <div className="segmented" aria-label="Route type">
          {(["loop", "point"] as const).map((k, i) => (
            <button
              key={k}
              aria-pressed={s.kind === k}
              onClick={() => {
                update({ kind: k });
                onPick(null);
              }}
            >
              {i ? "Point to point" : "Loop"}
            </button>
          ))}
        </div>
        <section className="field-group">
          <h2>Starting point</h2>
          <div className="location-field">
            <MapPin size={17} />
            <button
              onClick={() =>
                onPick(pick === "starting point" ? null : "starting point")
              }
            >
              {pick === "starting point" ? "Select on map…" : s.startName}
            </button>
            <button
              className="gps-button"
              title="Use my location as start"
              onClick={locate}
            >
              <LocateFixed size={16} />
            </button>
          </div>
          {s.kind === "point" && (
            <div className="location-field destination">
              <MapPin size={17} />
              <button onClick={() => onPick("destination")}>
                {s.destination
                  ? "Change destination"
                  : "Select destination on map"}
              </button>
            </div>
          )}
          {pick && (
            <button className="text-btn" onClick={() => onPick(null)}>
              <X size={13} /> Cancel map selection
            </button>
          )}
        </section>
        <section className="field-group">
          <div className="field-label">
            <h2>Target distance</h2>
          </div>
          <div className="distance-row">
            {[5, 10, 15].map((d) => (
              <button
                key={d}
                aria-pressed={d === s.distance_km && !custom}
                onClick={() => {
                  setCustom(false);
                  update({ distance_km: d });
                }}
              >
                {d} <small>km</small>
              </button>
            ))}
            <button aria-pressed={custom} onClick={() => setCustom(!custom)}>
              Custom
            </button>
          </div>
          {custom && (
            <input
              aria-label="Custom distance in kilometers"
              className="number-input"
              type="number"
              min="1"
              max="30"
              step=".1"
              value={s.distance_km}
              onChange={(e) => update({ distance_km: Number(e.target.value) })}
            />
          )}
        </section>
        <section className="field-group">
          <h2>Sunlight preference</h2>
          <div className="mode-select">
            <span className={"mode-dot " + s.mode} aria-hidden="true" />
            <select
              aria-label="Sunlight preference"
              value={s.mode}
              onChange={(e) => update({ mode: e.target.value as Mode })}
            >
              {(Object.entries(modes) as [Mode, string][]).map(
                ([key, name]) => (
                  <option key={key} value={key}>
                    {name}
                  </option>
                ),
              )}
            </select>
            <ChevronDown size={15} />
          </div>
        </section>
        <section className="field-group">
          <div className="field-label">
            <h2>Departure</h2>
            <span className="unit-note">Athens time</span>
          </div>
          <DateTime s={s} update={update} />
        </section>
        <section className="pace-row">
          <span>Running pace</span>
          <div>
            <button
              title="Faster running pace"
              onClick={() =>
                update({ pace_min_km: Math.max(2, s.pace_min_km - 0.25) })
              }
            >
              <Minus size={13} />
            </button>
            <b>
              {Math.floor(s.pace_min_km)}:
              {String(Math.round((s.pace_min_km % 1) * 60)).padStart(2, "0")}
            </b>
            <small>/ km</small>
            <button
              title="Slower running pace"
              onClick={() =>
                update({ pace_min_km: Math.min(20, s.pace_min_km + 0.25) })
              }
            >
              <Plus size={13} />
            </button>
          </div>
        </section>
        <button
          className="advanced-toggle"
          aria-expanded={advanced}
          onClick={() => setAdvanced(!advanced)}
        >
          More preferences <ChevronDown size={15} />
        </button>
        {advanced && (
          <div className="advanced-fields">
            {(
              [
                ["prefer_parks", "Prefer parks and paths"],
                ["avoid_stairs", "Avoid stairs"],
                ["avoid_unpaved", "Avoid unpaved paths"],
                ["minimize_repeats", "Minimize repeated streets"],
              ] as const
            ).map(([key, label]) => (
              <label key={key}>
                {label}
                <input
                  type="checkbox"
                  checked={s[key]}
                  onChange={(e) => update({ [key]: e.target.checked })}
                />
              </label>
            ))}
            <label>
              Maximum gain (m)
              <input
                type="number"
                min="0"
                placeholder="Any"
                value={s.max_gain_m ?? ""}
                onChange={(e) =>
                  update({
                    max_gain_m:
                      e.target.value === "" ? null : Number(e.target.value),
                  })
                }
              />
            </label>
            <h3>Objective weights</h3>
            {(Object.keys(s.weights) as (keyof typeof s.weights)[]).map((k) => (
              <label key={k}>
                {k}
                <input
                  type="range"
                  aria-label={k + " weight"}
                  min="0"
                  max="5"
                  step=".5"
                  value={s.weights[k]}
                  onChange={(e) =>
                    update({
                      weights: { ...s.weights, [k]: Number(e.target.value) },
                    })
                  }
                />
                <b>{s.weights[k]}</b>
              </label>
            ))}
          </div>
        )}
      </div>
      <div className="pane-footer">
        {message && (
          <p role="status" className="form-error">
            {message}
          </p>
        )}
        <button
          className="generate"
          onClick={onGenerate}
          disabled={busy || !!pick}
        >
          {busy && <span className="spinner" />}
          {busy
            ? "Calculating routes…"
            : hasRoute
              ? "Regenerate routes"
              : "Generate routes"}
        </button>
      </div>
    </>
  );
}
