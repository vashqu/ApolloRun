import { departureTime } from "./civilTime";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  Bookmark,
  ChartNoAxesColumnIncreasing,
  ChevronUp,
  CircleHelp,
  Compass,
  Info,
  MapPin,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Route as RouteIcon,
  Sun,
  X,
} from "lucide-react";
import MapView from "./MapView";
import Planner, { DateTime } from "./Planner";
import SolarTimeline from "./SolarTimeline";
import Analysis, { segmentText } from "./Analysis";
import Run, { type RunMapState } from "./Run";
import Saved from "./Saved";
import { getPreference, setPreference } from "./storage";
import {
  api,
  initialSettings,
  type City,
  type Coord,
  type Route,
  type Segment,
  type Settings,
  type Solar,
} from "./types";
type Tab = "Explore" | "Plan" | "Run" | "Saved";
const tabs = [
  { name: "Explore", Icon: Compass },
  { name: "Plan", Icon: RouteIcon },
  { name: "Run", Icon: Activity },
  { name: "Saved", Icon: Bookmark },
] as const;
function Logo() {
  return (
    <span className="brand">
      <img src="/icons/apollo.png" alt="" width="43" height="43" />
      <span>ApolloRun</span>
    </span>
  );
}
export default function App() {
  const [tab, setTab] = useState<Tab>("Plan"),
    [s, setSettings] = useState<Settings>(initialSettings),
    [ready, setReady] = useState(false),
    [dark, setDark] = useState(false);
  const [city, setCity] = useState<City | null>(null),
    [solar, setSolar] = useState<Solar | null>(null),
    [pick, setPick] = useState<string | null>(null),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const [routes, setRoutes] = useState<Route[]>([]),
    [selected, setSelected] = useState(0),
    [analysis, setAnalysis] = useState(false),
    [info, setInfo] = useState(false),
    [inspect, setInspect] = useState<Segment | null>(null);
  const [run, setRun] = useState<RunMapState | null>(null),
    [collapsed, setCollapsed] = useState(false),
    [online, setOnline] = useState(navigator.onLine);
  const request = useRef<AbortController | null>(null),
    replan = useRef(false);
  const route = routes[selected] ?? null;
  useEffect(() => {
    Promise.all([
      getPreference<Settings>("planner"),
      getPreference<boolean>("dark"),
    ])
      .then(([v, d]) => {
        if (v)
          setSettings({
            ...initialSettings,
            ...v,
            weights: { ...initialSettings.weights, ...v.weights },
          });
        setDark(d ?? false);
      })
      .catch(() => {})
      .finally(() => setReady(true));
    api<City>("city")
      .then(setCity)
      .catch(() => {});
    const connection = () => setOnline(navigator.onLine);
    window.addEventListener("online", connection);
    window.addEventListener("offline", connection);
    return () => {
      window.removeEventListener("online", connection);
      window.removeEventListener("offline", connection);
      request.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (ready) {
      setPreference("planner", s).catch(() => {});
      setPreference("dark", dark).catch(() => {});
    }
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  }, [s, ready, dark]);
  const generate = useCallback(async (settings: Settings, open: boolean) => {
    request.current?.abort();
    const ctrl = new AbortController();
    request.current = ctrl;
    if (settings.kind === "point" && !settings.destination) {
      setMessage("Select a destination on the map.");
      setBusy(false);
      return;
    }
    if (
      !Number.isFinite(settings.distance_km) ||
      settings.distance_km < 0.2 ||
      settings.distance_km > 42.2
    ) {
      setMessage("Choose a distance between 0.2 and 42.2 km.");
      setBusy(false);
      return;
    }
    setBusy(true);
    setMessage("");
    setInspect(null);
    const {
      start,
      distance_km,
      pace_min_km,
      mode,
      prefer_parks,
      avoid_stairs,
      avoid_unpaved,
      minimize_repeats,
      max_gain_m,
      weights,
    } = settings;
    try {
      const result = await api<{ routes: Route[]; warnings: string[] }>(
        "routes",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            start,
            destination: settings.kind === "loop" ? null : settings.destination,
            distance_km,
            departure: departureTime(settings),
            pace_min_km,
            mode,
            prefer_parks,
            avoid_stairs,
            avoid_unpaved,
            minimize_repeats,
            max_gain_m,
            weights,
          }),
          signal: ctrl.signal,
        },
      );
      if (ctrl.signal.aborted) return;
      setRoutes(
        result.routes.map((r) => ({
          ...r,
          plan: settings,
          course_name: `${settings.startName} · ${(r.stats.distance_m / 1000).toFixed(2)} km · ${r.name} · ${settings.date}`,
          warnings: [...new Set([...(result.warnings || []), ...r.warnings])],
        })),
      );
      setSelected(0);
      if (result.routes.length) {
        if (open) {
          setAnalysis(true);
          setCollapsed(false);
        }
      } else
        setMessage(
          "No connected route found. Try another distance or starting point.",
        );
    } catch (e) {
      if (!ctrl.signal.aborted)
        setMessage(
          navigator.onLine
            ? e instanceof Error
              ? e.message
              : String(e)
            : "Route generation requires a connection. Open a saved route to run offline.",
        );
    } finally {
      if (!ctrl.signal.aborted) setBusy(false);
    }
  }, []);
  const update = useCallback(
    (v: Partial<Settings>) => {
      request.current?.abort();
      setBusy(false);
      setMessage("");
      setInspect(null);
      const keys = Object.keys(v);
      if (
        route &&
        (keys.includes("time") ||
          keys.includes("fold") ||
          keys.includes("pace_min_km") ||
          keys.includes("date"))
      )
        replan.current = true;
      else if (
        keys.some((k) => !["date", "time", "fold", "pace_min_km"].includes(k))
      )
        replan.current = false;
      setRoutes([]);
      setSelected(0);
      setAnalysis(false);
      setSettings((s) => ({ ...s, ...v }));
    },
    [route],
  );
  useEffect(() => {
    if (!replan.current) return;
    const t = setTimeout(() => {
      replan.current = false;
      void generate(s, false);
    }, 650);
    return () => clearTimeout(t);
  }, [s, generate]);
  const changeTab = (v: Tab) => {
    setTab(v);
    setPick(null);
    setInspect(null);
    setCollapsed(false);
    setInfo(false);
  };
  const mapPick = (point: Coord) => {
    if (pick === "destination") update({ destination: point });
    else update({ start: point, startName: "Selected map point" });
    setPick(null);
    setCollapsed(false);
  };
  const pickPoint = (v: string | null) => {
    setPick(v);
    if (v) setCollapsed(true);
  };
  const nav = (
    <>
      {tabs.map(({ name, Icon }) => (
        <button
          key={name}
          className={name === tab ? "active" : ""}
          aria-current={name === tab ? "page" : undefined}
          onClick={() => changeTab(name)}
        >
          <Icon size={18} />
          {name}
        </button>
      ))}
    </>
  );
  const onTime = useCallback((time: string) => update({ time }), [update]);
  const activeRoute = tab === "Run" ? (run?.route ?? route) : route;
  return (
    <div className="application">
      <header className="topbar">
        <button
          className="home-button"
          aria-label="ApolloRun planner"
          onClick={() => changeTab("Plan")}
        >
          <Logo />
        </button>
        <nav className="desktop-nav" aria-label="Main navigation">
          {nav}
        </nav>
        <div className="header-right">
          <span className="city-tag">
            <MapPin size={14} /> Athens, Greece{!online && " · Offline"}
          </span>
          <button
            title="Toggle light and dark theme"
            onClick={() => setDark(!dark)}
          >
            {dark ? <Sun size={18} /> : <Moon size={18} />}
          </button>
          <button title="Data information" onClick={() => setInfo(!info)}>
            <CircleHelp size={18} />
          </button>
        </div>
      </header>
      <main
        className={
          "workspace tab-" + tab.toLowerCase() + (collapsed ? " collapsed" : "")
        }
      >
        <aside className="sidebar" aria-label={tab + " controls"}>
          <button
            className="mobile-handle"
            aria-label={collapsed ? "Expand controls" : "Collapse controls"}
            onClick={() => setCollapsed(!collapsed)}
          >
            <i />
            {collapsed && (
              <span>
                {tab === "Plan" ? "Route planner" : tab} <ChevronUp size={14} />
              </span>
            )}
          </button>
          {tab === "Plan" &&
            (analysis && route ? (
              <Analysis
                routes={routes}
                selected={selected}
                setSelected={setSelected}
                onClose={() => setAnalysis(false)}
                onRun={() => changeTab("Run")}
              />
            ) : (
              <Planner
                s={s}
                update={update}
                pick={pick}
                onPick={pickPoint}
                onGenerate={() => {
                  replan.current = false;
                  void generate(s, true);
                }}
                busy={busy}
                message={message}
                onError={setMessage}
                hasRoute={!!route}
              />
            ))}
          {tab === "Explore" && (
            <div className="pane-body explore">
              <h1>Sun &amp; shadow</h1>
              <p>Athens local time</p>
              <section className="field-group">
                <h2>Date and time</h2>
                <DateTime s={s} update={update} />
              </section>
              <div className="solar-stats">
                <div>
                  <Sun />
                  <small>Solar elevation</small>
                  <b>{solar ? solar.elevation.toFixed(1) + "°" : "—"}</b>
                </div>
                <div>
                  <Compass />
                  <small>Azimuth</small>
                  <b>{solar ? solar.azimuth.toFixed(1) + "°" : "—"}</b>
                </div>
              </div>
              <section className="field-group">
                <h2>Building heights</h2>
                <p>
                  Tap a building to inspect its height and source. Recorded
                  heights, estimates from floor counts and fallback assumptions
                  influence the predicted shadows.
                </p>
              </section>
              <button className="subtle-button" onClick={() => setInfo(true)}>
                <Info size={16} /> Data and coverage
              </button>
            </div>
          )}
          <div hidden={tab !== "Run"} className="run-holder">
            <Run
              route={route}
              onMapUpdate={setRun}
              onPlan={(start) => {
                changeTab("Plan");
                setAnalysis(false);
                if (start) update({ start, startName: "Current location" });
              }}
            />
          </div>
          {tab === "Saved" && (
            <div className="saved-holder">
              <Saved
                onPlan={() => changeTab("Plan")}
                onOpen={(r) => {
                  request.current?.abort();
                  replan.current = false;
                  setBusy(false);
                  if (r.plan) setSettings({ ...initialSettings, ...r.plan });
                  setRoutes([r]);
                  setSelected(0);
                  setAnalysis(true);
                  changeTab("Plan");
                }}
              />
            </div>
          )}
        </aside>
        <div className="map-region">
          <button
            className="toggle-sidebar"
            aria-label={collapsed ? "Show controls" : "Hide controls"}
            onClick={() => setCollapsed(!collapsed)}
          >
            {collapsed ? (
              <PanelLeftOpen size={17} />
            ) : (
              <PanelLeftClose size={17} />
            )}
          </button>
          <MapView
            contextUrl={city?.context_url}
            dark={dark}
            at={departureTime(s)}
            start={activeRoute?.geometry.coordinates[0] ?? s.start}
            destination={s.kind === "point" ? s.destination : null}
            route={activeRoute}
            run={tab === "Run" ? run : null}
            pick={pick}
            active={tab === "Run"}
            onPick={mapPick}
            onSolar={setSolar}
            onInspect={setInspect}
            onLocate={(pos) => {
              if (pick) mapPick(pos);
            }}
          />
          <div className="under-map">
            <div className="map-legend">
              {activeRoute ? (
                <>
                  <b>Exposure</b>
                  <span>
                    <i className="sun-key" />
                    Sunlit
                  </span>
                  <span>
                    <i className="shade-key" />
                    Shaded
                  </span>
                  <span>
                    <i className="mixed-key" />
                    Mixed
                  </span>
                  {solar?.night && (
                    <span>
                      <i style={{ background: "#535779" }} />
                      Night
                    </span>
                  )}
                  <span className="unknown-key">
                    <i />
                    Unknown
                  </span>
                </>
              ) : (
                <span>
                  <i className="shadow-key" />
                  Building shadow
                </span>
              )}
            </div>
            {tab !== "Run" && !pick && (
              <SolarTimeline
                date={s.date}
                time={s.time}
                solar={solar}
                onTime={onTime}
              />
            )}
          </div>
          {route && tab === "Plan" && !analysis && (
            <button
              className="view-results"
              onClick={() => {
                setAnalysis(true);
                setCollapsed(false);
              }}
            >
              <ChartNoAxesColumnIncreasing size={16} /> Compare {routes.length}{" "}
              route{routes.length !== 1 ? "s" : ""}
            </button>
          )}
          {inspect && (
            <div className="inspection">
              <button title="Close segment" onClick={() => setInspect(null)}>
                <X size={16} />
              </button>
              <strong>{inspect.name || "Pedestrian path"}</strong>
              <p>
                {segmentText(inspect)} · {Math.round(inspect.length_m)} m
              </p>
            </div>
          )}
        </div>
      </main>
      <nav className="mobile-nav" aria-label="Mobile navigation">
        {nav}
      </nav>
      {info && (
        <div className="dialog-backdrop" onClick={() => setInfo(false)}>
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="about"
            className="dialog"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              aria-label="Close data information"
              onClick={() => setInfo(false)}
            >
              <X size={20} />
            </button>
            <h2 id="about">Data &amp; coverage</h2>
            <p>
              The active extract covers {city?.name ?? "Athens"}. Building
              shadows model direct solar visibility over a flat surface. Tree
              canopies, cloud cover and reflected light are outside the model.
            </p>
            {city && (
              <>
                <h3>Dataset quality</h3>
                <dl className="quality-list">
                  {Object.entries({
                    ...city.quality,
                    ...Object.fromEntries(
                      Object.entries(
                        (city.quality?.heights ?? {}) as Record<string, number>,
                      ).map(([k, v]) => [k + " heights", v]),
                    ),
                  })
                    .filter(
                      ([, v]) => typeof v === "number" || typeof v === "string",
                    )
                    .map(([k, v]) => (
                      <div key={k}>
                        <dt>{k.replaceAll("_", " ")}</dt>
                        <dd>
                          {typeof v === "number"
                            ? v.toLocaleString()
                            : String(v)}
                        </dd>
                      </div>
                    ))}
                </dl>
              </>
            )}
            <p>
              Street and building data © OpenStreetMap contributors. Additional
              building data from EUBUCCO. Attribution and dataset details
              accompany the extract.
            </p>
            <p>
              <a href="/api/credits" target="_blank" rel="noreferrer">
                Sources, licenses and attribution
              </a>
            </p>
            <p>
              <a
                href="/third-party-licenses.txt"
                target="_blank"
                rel="noreferrer"
              >
                Software licenses
              </a>
            </p>
            <a href="/api/data" download>
              Download the source extract
            </a>
          </section>
        </div>
      )}
    </div>
  );
}
