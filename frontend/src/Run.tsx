import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Crosshair,
  Flag,
  LocateFixed,
  Navigation,
  Pause,
  Play,
  Route as RouteIcon,
  Sun,
  Watch,
} from "lucide-react";
import type { Route } from "./types";
import {
  assessFix,
  currentPace,
  distance,
  instruction,
  matchRoute,
  routeLegs,
  toFix,
} from "./gps";
import type { Coordinate, Fix } from "./gps";
import {
  checkpoint,
  getDraft,
  getPreference,
  setPreference,
  startActivity,
} from "./storage";
import type { Activity, RunMeta } from "./storage";
import { exportActivity } from "./gpx";
import { GarminHelp } from "./GarminHelp";
import "./fieldbook.css";

export interface RunMapState {
  position: Coordinate | null;
  track: Coordinate[][];
  follow: boolean;
  progressM: number;
  route: Route | null;
}
interface Props {
  route: Route | null;
  onPlan: (start?: Coordinate) => void;
  onMapUpdate?: (state: RunMapState) => void;
}
interface Options {
  follow: boolean;
  alerts: boolean;
  awake: boolean;
  forecast: boolean;
}
const defaults: Options = {
  follow: true,
  alerts: true,
  awake: true,
  forecast: false,
};
const freshMatch = () => ({
  progressM: 0,
  segment: 0,
  offRoute: false,
  confident: false,
});
export function formatTime(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return (
    (s >= 3600 ? Math.floor(s / 3600) + ":" : "") +
    String(Math.floor(s / 60) % 60).padStart(2, "0") +
    ":" +
    String(s % 60).padStart(2, "0")
  );
}
const pace = (s: number | null) =>
  s === null || !Number.isFinite(s) ? "—" : formatTime(s * 1000);
const message = (e: unknown) =>
  e instanceof Error ? e.message : "Device storage is unavailable.";
export function Run({ route, onPlan, onMapUpdate }: Props) {
  const [session, setSession] = useState<Activity | null>(null);
  const current = useRef<Activity | null>(null);
  const [ready, setReady] = useState(false),
    [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false),
    [now, setNow] = useState(Date.now),
    [options, setOptions] = useState(defaults);
  const [notice, setNotice] = useState(""),
    [gpsStatus, setGpsStatus] = useState("Waiting for GPS");
  const [liveExposure, setLiveExposure] = useState<string>(""),
    [wake, setWake] = useState(false);
  const [recovered, setRecovered] = useState(false),
    [position, setPosition] = useState<Coordinate | null>(null);
  const [confirmReplan, setConfirmReplan] = useState(false);
  const running = useRef(false),
    work = useRef<Promise<void>>(Promise.resolve());
  const release = useRef<(() => void) | null>(null);
  const updateMap = useRef(onMapUpdate);
  useEffect(() => {
    updateMap.current = onMapUpdate;
  }, [onMapUpdate]);
  const apply = useCallback((a: Activity) => {
    current.current = a;
    setSession(a);
  }, []);
  const stop = useCallback(() => {
    running.current = false;
    setRecording(false);
    release.current?.();
    release.current = null;
  }, []);
  const enqueue = useCallback(
    (fn: () => Promise<void>) => {
      const done = work.current.then(fn);
      work.current = done.catch((e) => {
        stop();
        setNotice(message(e));
      });
      return work.current;
    },
    [stop],
  );

  useEffect(() => {
    let live = true;
    getDraft()
      .then((a) => {
        if (!live) return;
        if (a) {
          apply(a);
          setRecovered(true);
          setPosition(a.track.at(-1)?.at(-1)?.point ?? null);
        }
        setReady(true);
      })
      .catch((e) => {
        if (live) setNotice(message(e));
      });
    getPreference<Options>("navigation")
      .then((p) => {
        if (p && live) setOptions({ ...defaults, ...p });
      })
      .catch(() => {});
    return () => {
      live = false;
      running.current = false;
      release.current?.();
      release.current = null;
    };
  }, [apply]);

  const active = session && session.meta.status !== "finished" ? session : null;
  const planned = active ? active.route : route;
  const legs = useMemo(() => (planned ? routeLegs(planned) : []), [planned]);
  const lastSection = useRef<number | null>(null);
  const sendPosition = useCallback(
    (fix: Fix) => {
      void enqueue(async () => {
        const a = current.current;
        if (!a || !running.current || a.meta.status !== "running") return;
        const last = a.track.at(-1)?.at(-1);
        const sameSection = lastSection.current === a.meta.section;
        const status = assessFix(
          fix,
          sameSection ? last : undefined,
          Date.now(),
        );
        if (
          status === "inaccurate" ||
          status === "jump" ||
          status === "stale"
        ) {
          setGpsStatus("Waiting for a reliable fix");
          return;
        }
        if (status === "drift") {
          setGpsStatus("GPS ready");
          return;
        }
        const moved =
          status === "move" && last ? distance(last.point, fix.point) : 0;
        const section = a.meta.section + (status === "gap" ? 1 : 0);
        const t = Date.now();
        const match = legs.length
          ? matchRoute(fix, legs, a.meta.match, moved)
          : a.meta.match;
        const meta = {
          ...a.meta,
          section,
          checkpoint: t,
          activeMs: a.meta.activeMs + Math.max(0, t - a.meta.checkpoint),
          sequence: a.meta.sequence + 1,
          distanceM: a.meta.distanceM + moved,
          match,
        };
        await checkpoint(a.meta, meta, fix);
        const track = a.track.slice();
        if (status === "first" || status === "gap" || !track.length)
          track.push([fix]);
        else track[track.length - 1] = [...track[track.length - 1], fix];
        lastSection.current = section;
        apply({ ...a, meta, track });
        setPosition(fix.point);
        setGpsStatus("GPS ready");
      });
    },
    [legs, apply, enqueue],
  );

  const pause = useCallback(
    (why = "") => {
      running.current = false;
      void enqueue(async () => {
        const a = current.current;
        if (!a || a.meta.status !== "running") return;
        const t = Date.now();
        const meta: RunMeta = {
          ...a.meta,
          status: "paused",
          activeMs: a.meta.activeMs + Math.max(0, t - a.meta.checkpoint),
          checkpoint: t,
        };
        await checkpoint(a.meta, meta);
        apply({ ...a, meta });
        stop();
        if (why) setNotice(why);
      });
    },
    [apply, enqueue, stop],
  );

  useEffect(() => {
    if (!recording) return;
    const watch = navigator.geolocation.watchPosition(
      (p) => sendPosition(toFix(p)),
      (e) => {
        if (e.code === 1)
          pause(
            "Location permission was denied. Enable location access and resume.",
          );
        else
          setGpsStatus(
            e.code === 3
              ? "GPS timed out · retrying"
              : "Waiting for GPS signal",
          );
      },
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 15000 },
    );
    const visibility = () => {
      if (document.hidden)
        pause(
          "Paused when the app went into the background. Resume when ready.",
        );
    };
    document.addEventListener("visibilitychange", visibility);
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    const heartbeat = window.setInterval(() => {
      void enqueue(async () => {
        const a = current.current,
          t = Date.now();
        if (!running.current || !a || t - a.meta.checkpoint < 5000) return;
        const meta = {
          ...a.meta,
          checkpoint: t,
          activeMs: a.meta.activeMs + t - a.meta.checkpoint,
        };
        await checkpoint(a.meta, meta);
        apply({ ...a, meta });
      });
    }, 5000);
    return () => {
      navigator.geolocation.clearWatch(watch);
      clearInterval(timer);
      clearInterval(heartbeat);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [recording, sendPosition, pause, enqueue, apply]);

  useEffect(() => {
    if (!recording || !options.awake || !navigator.wakeLock) {
      setWake(false);
      return;
    }
    let sentinel: WakeLockSentinel | undefined,
      canceled = false;
    navigator.wakeLock
      .request("screen")
      .then(async (lock) => {
        if (canceled) {
          await lock.release();
          return;
        }
        sentinel = lock;
        setWake(true);
        lock.addEventListener("release", () => setWake(false), { once: true });
      })
      .catch(() => setWake(false));
    return () => {
      canceled = true;
      void sentinel?.release().catch(() => {});
      setWake(false);
    };
  }, [options.awake, recording]);

  const match = active?.meta.match;
  const edge = active?.route?.segments[match?.segment ?? 0];
  const bucket = Math.floor(now / 60000);
  useEffect(() => {
    if (!recording || !options.forecast || !match?.confident || !edge) {
      setLiveExposure("");
      return;
    }
    const ctrl = new AbortController();
    setLiveExposure("");
    const params = new URLSearchParams({
      edge_id: String(edge.edge_id),
      at: new Date().toISOString(),
    });
    fetch("/api/exposure?" + params, { signal: ctrl.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error("Unavailable");
        const e = await res.json();
        if (!ctrl.signal.aborted)
          setLiveExposure(
            e.night
              ? "Sun below horizon"
              : typeof e.shade === "number"
                ? Math.round(100 * e.shade) + "% of segment shaded"
                : "Coverage unknown",
          );
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setLiveExposure("Live estimate unavailable");
      });
    return () => ctrl.abort();
  }, [recording, options.forecast, edge, match?.confident, bucket]);

  const trackPoints = useMemo(
    () => session?.track.map((s) => s.map((f) => f.point)) ?? [],
    [session?.track],
  );
  useEffect(() => {
    updateMap.current?.({
      position,
      track: trackPoints,
      follow: options.follow && recording,
      progressM: match?.progressM ?? 0,
      route: planned,
    });
  }, [
    position,
    trackPoints,
    match?.progressM,
    planned,
    options.follow,
    recording,
  ]);

  async function acquire() {
    if (!navigator.locks || release.current) return;
    await new Promise<void>((resolve, reject) => {
      navigator.locks
        .request("apollorun-recording", { ifAvailable: true }, (lock) => {
          if (!lock) {
            reject(
              new Error(
                "This run is open in another tab. Pause it there first.",
              ),
            );
            return;
          }
          return new Promise<void>((unlock) => {
            release.current = unlock;
            resolve();
          });
        })
        .catch(reject);
    });
  }
  async function begin() {
    if (busy) return;
    if (!navigator.geolocation || !window.isSecureContext) {
      setNotice("Use HTTPS or localhost to enable GPS on this device.");
      return;
    }
    setBusy(true);
    setNotice("");
    await enqueue(async () => {
      await acquire();
      const a = current.current;
      if (!a || a.meta.status === "finished") {
        apply(await startActivity(route));
        setPosition(null);
      } else {
        const meta: RunMeta = {
          ...a.meta,
          status: "running",
          checkpoint: Date.now(),
          section: a.meta.section + 1,
        };
        await checkpoint(a.meta, meta);
        apply({ ...a, meta });
      }
      lastSection.current = null;
      setRecovered(false);
      running.current = true;
      setRecording(true);
      setNow(Date.now());
      setGpsStatus("Waiting for GPS");
    });
    setBusy(false);
  }
  async function finish() {
    setBusy(true);
    running.current = false;
    await enqueue(async () => {
      await acquire();
      const a = current.current;
      if (!a || a.meta.status === "finished") {
        stop();
        return;
      }
      const t = Date.now();
      const meta: RunMeta = {
        ...a.meta,
        status: "finished",
        checkpoint: t,
        activeMs:
          a.meta.activeMs +
          (recording && !recovered ? Math.max(0, t - a.meta.checkpoint) : 0),
      };
      await checkpoint(a.meta, meta);
      apply({ ...a, meta });
      stop();
      setRecovered(false);
      setNotice("Run saved on this device.");
    });
    setBusy(false);
  }
  function replacePlan() {
    void enqueue(async () => {
      const a = current.current;
      if (!a || !route || a.meta.status === "finished") return;
      await acquire();
      const meta = { ...a.meta, match: freshMatch() };
      await checkpoint(a.meta, meta, undefined, route);
      apply({ ...a, meta, route });
      if (!running.current) stop();
    });
  }
  function option(key: keyof Options) {
    const next = { ...options, [key]: !options[key] };
    setOptions(next);
    setPreference("navigation", next).catch((e) => setNotice(message(e)));
  }
  const m = session?.meta,
    finished = m?.status === "finished";
  const elapsed =
    (m?.activeMs ?? 0) + (recording && m ? Math.max(0, now - m.checkpoint) : 0);
  const durationPace = m && m.distanceM > 0 ? elapsed / m.distanceM : null;
  const remaining = planned
    ? Math.max(0, planned.stats.distance_m - (match?.progressM ?? 0))
    : null;
  return (
    <section className="field-panel" aria-label="Run navigation">
      <div className="field-title">
        <h2>
          {finished
            ? "Run complete"
            : active
              ? recording
                ? "Your run"
                : "Run paused"
              : "Run navigation"}
        </h2>
      </div>
      <p className="field-sub">
        {active || finished
          ? m?.name
          : planned
            ? planned.name
            : "Record an open run or follow a planned course."}
      </p>
      {recovered && (
        <p className="field-notice" role="status">
          Recovered your last checkpoint. Resume to continue in a new track
          segment.
        </p>
      )}
      {(active || finished) && (
        <>
          <div className="field-metrics">
            <div>
              <span>Distance</span>
              <strong>
                {((m?.distanceM ?? 0) / 1000).toFixed(2)} <small>km</small>
              </strong>
            </div>
            <div>
              <span>Elapsed time</span>
              <strong>{formatTime(elapsed)}</strong>
            </div>
            <div>
              <span>Current pace</span>
              <strong>
                {pace(
                  recording
                    ? currentPace(session!.track.at(-1) ?? [], now)
                    : null,
                )}{" "}
                <small>/km</small>
              </strong>
            </div>
            <div>
              <span>Average pace</span>
              <strong>
                {pace(durationPace)} <small>/km</small>
              </strong>
            </div>
          </div>
          {active && planned && (
            <div className="field-direction">
              <Navigation size={20} />
              <div>
                <b>{instruction(planned, active.meta.match)}</b>
                <small>
                  {((remaining ?? 0) / 1000).toFixed(2)} km remaining
                </small>
              </div>
            </div>
          )}
          {recording && (
            <div className="field-line">
              <Crosshair size={16} />
              {gpsStatus}
            </div>
          )}
          {active && planned && (
            <div className="field-line">
              <Sun size={16} />
              {liveExposure ||
                (edge?.shade != null
                  ? Math.round(100 * edge.shade) + "% shaded at planned time"
                  : "Exposure unavailable")}
            </div>
          )}
          {match?.offRoute && options.alerts && (
            <div className="field-notice" role="alert">
              You are off course. Your planned route is still available.
              <button
                className="field-text"
                onClick={() => setConfirmReplan(true)}
              >
                Replan from here
              </button>
            </div>
          )}
          {confirmReplan && position && (
            <div className="field-notice">
              <p>
                Use this GPS location as a new starting point in the planner?
              </p>
              <button
                className="field-secondary"
                onClick={() => {
                  setConfirmReplan(false);
                  onPlan(position);
                }}
              >
                Use location
              </button>{" "}
              <button
                className="field-text"
                onClick={() => setConfirmReplan(false)}
              >
                Cancel
              </button>
            </div>
          )}
          {active && route && route.id !== active.route?.id && (
            <button className="field-secondary" onClick={replacePlan}>
              Use selected course for this run
            </button>
          )}
        </>
      )}
      {notice && (
        <p className="field-notice" role="status">
          {notice}
        </p>
      )}
      <div className="field-actions">
        {recording ? (
          <button className="field-primary" onClick={() => pause()}>
            <Pause size={17} />
            Pause run
          </button>
        ) : (
          <button
            className="field-primary"
            disabled={!ready || busy}
            onClick={begin}
          >
            <Play size={17} />
            {active
              ? "Resume run"
              : finished
                ? "Start another run"
                : "Start run"}
          </button>
        )}
        {active && (
          <button className="field-secondary" disabled={busy} onClick={finish}>
            <Flag size={17} />
            Finish
          </button>
        )}
        {!active && !finished && !planned && (
          <button className="field-secondary" onClick={() => onPlan()}>
            <RouteIcon size={17} />
            Plan a route
          </button>
        )}
        {finished && session && session.track.length > 0 && (
          <button
            className="field-secondary"
            onClick={() => exportActivity(session)}
          >
            Export GPX
          </button>
        )}
      </div>
      {finished && <GarminHelp />}
      <details className="field-help">
        <summary>Navigation settings</summary>
        <label>
          <input
            type="checkbox"
            checked={options.follow}
            onChange={() => option("follow")}
          />{" "}
          <LocateFixed size={15} />
          Follow my position
        </label>
        <label>
          <input
            type="checkbox"
            checked={!!options.forecast}
            onChange={() => option("forecast")}
          />
          Fetch live sunlight for matched streets
        </label>
        <p>
          Live forecasts send the matched planned street ID and current time to
          this server. GPS coordinates and your recorded track stay on this
          device.
        </p>
        <label>
          <input
            type="checkbox"
            checked={options.alerts}
            onChange={() => option("alerts")}
          />
          Off-course alerts
        </label>
        <label>
          <input
            type="checkbox"
            checked={options.awake}
            disabled={!navigator.wakeLock}
            onChange={() => option("awake")}
          />{" "}
          <Watch size={15} />
          Keep screen awake{" "}
          {wake ? "· active" : !navigator.wakeLock ? "· unavailable" : ""}
        </label>
      </details>
      <p className="field-foot">
        Keep this app visible while recording. Locking the screen or switching
        apps can interrupt GPS. Your recorded track stays on this device.
      </p>
    </section>
  );
}
export default Run;
