import { useEffect, useRef, useState } from "react";
import {
  Map as GLMap,
  GeoJSONSource,
  Marker,
  ScaleControl,
  setWorkerUrl,
} from "maplibre-gl";
import type { StyleSpecification, LayerSpecification } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import type { FeatureCollection } from "geojson";
import {
  Box,
  Check,
  Crosshair,
  Layers3,
  Minus,
  Navigation2,
  Plus,
  Scan,
  X,
} from "lucide-react";
import type { Coord, Route, Solar, Segment } from "./types";
import { api, startPoint } from "./types";
import type { RunMapState } from "./Run";
setWorkerUrl(workerUrl);
const empty: FeatureCollection = { type: "FeatureCollection", features: [] };
const context = "/athens-context.geojson";
type LayerToggle = "buildings" | "shadows" | "route";
const groupIds: Record<LayerToggle, string[]> = {
  buildings: ["buildings", "extrusions"],
  shadows: ["shadows"],
  route: ["route-halo", "route-line"],
};
function style(dark: boolean): StyleSpecification {
  const ground = dark ? "#24332f" : "#f2f0e9",
    park = dark ? "#435d45" : "#c7d6bb",
    road = dark ? "#617068" : "#fffefa",
    outline = dark ? "#394840" : "#d5d2c8",
    building = dark ? "#536158" : "#dedbd1";
  const layers: LayerSpecification[] = [
    { id: "base", type: "background", paint: { "background-color": ground } },
    {
      id: "overview-parks",
      type: "fill",
      source: "context",
      filter: ["==", "kind", "park"],
      paint: { "fill-color": park },
    },
    {
      id: "overview-roads",
      type: "line",
      source: "context",
      filter: ["==", "kind", "road"],
      paint: {
        "line-color": road,
        "line-width": ["interpolate", ["linear"], ["zoom"], 12, 1.2, 16, 9],
      },
    },
    {
      id: "parks",
      type: "fill",
      source: "parks",
      paint: {
        "fill-color": park,
        "fill-outline-color": dark ? "#547352" : "#b9c8ab",
      },
    },
    {
      id: "road-case",
      type: "line",
      source: "streets",
      filter: ["!in", "highway", "footway", "path", "steps"],
      paint: {
        "line-color": outline,
        "line-width": [
          "interpolate",
          ["linear"],
          ["zoom"],
          13,
          1.5,
          15,
          5.5,
          18,
          19,
        ],
      },
    },
    {
      id: "roads",
      type: "line",
      source: "streets",
      filter: ["!in", "highway", "footway", "path", "steps"],
      paint: {
        "line-color": road,
        "line-width": [
          "interpolate",
          ["linear"],
          ["zoom"],
          13,
          1,
          15,
          4.3,
          18,
          16,
        ],
      },
    },
    {
      id: "paths",
      type: "line",
      source: "streets",
      filter: ["in", "highway", "footway", "path", "steps"],
      paint: {
        "line-color": dark ? "#79877b" : "#c7bea9",
        "line-dasharray": [2, 1],
        "line-width": [
          "interpolate",
          ["linear"],
          ["zoom"],
          14,
          0.8,
          16,
          2.2,
          19,
          5,
        ],
      },
    },
    {
      id: "shadows",
      type: "fill",
      source: "shadows",
      paint: {
        "fill-color": dark ? "#161f29" : "#627c92",
        "fill-opacity": 0.3,
      },
    },
    {
      id: "buildings",
      type: "fill",
      source: "buildings",
      paint: { "fill-color": building, "fill-outline-color": outline },
    },
    {
      id: "extrusions",
      type: "fill-extrusion",
      source: "buildings",
      layout: { visibility: "none" },
      paint: {
        "fill-extrusion-color": building,
        "fill-extrusion-height": ["get", "height_m"],
        "fill-extrusion-opacity": 0.91,
      },
    },
    {
      id: "street-names",
      type: "symbol",
      source: "streets",
      minzoom: 14.7,
      layout: {
        "symbol-placement": "line",
        "text-field": ["get", "name"],
        "text-font": ["Arial", "sans-serif"],
        "text-size": 11,
        "symbol-spacing": 250,
      },
      paint: {
        "text-color": dark ? "#c6d0c8" : "#79796f",
        "text-halo-color": ground,
        "text-halo-width": 1.4,
      },
    },
    {
      id: "route-halo",
      type: "line",
      source: "route",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": dark ? "#162b32" : "#fff", "line-width": 8 },
    },
    {
      id: "route-line",
      type: "line",
      source: "route",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": [
          "case",
          ["==", ["get", "night"], true],
          "#535779",
          ["==", ["get", "sun"], -1],
          "#81868b",
          [
            "interpolate",
            ["linear"],
            ["get", "sun"],
            0,
            "#407cb9",
            0.35,
            "#7099b3",
            0.65,
            "#c4aa64",
            1,
            "#e9ab1f",
          ],
        ],
        "line-width": 4.8,
      },
    },
    {
      id: "completed",
      type: "line",
      source: "completed",
      paint: { "line-color": "#2a6353", "line-width": 4.6 },
    },
    {
      id: "track",
      type: "line",
      source: "track",
      paint: { "line-color": "#158463", "line-width": 3 },
    },
    {
      id: "landmark-names",
      type: "symbol",
      source: "places",
      filter: ["==", "kind", "landmark"],
      minzoom: 14.5,
      layout: {
        "text-field": ["get", "name"],
        "text-font": ["Arial", "sans-serif"],
        "text-size": 11,
        "text-max-width": 10,
        "text-padding": 12,
      },
      paint: {
        "text-color": dark ? "#c0d2ad" : "#617654",
        "text-halo-color": ground,
        "text-halo-width": 1.8,
      },
    },
    {
      id: "district-names",
      type: "symbol",
      source: "places",
      filter: ["==", "kind", "neighborhood"],
      layout: {
        "text-field": ["upcase", ["get", "name"]],
        "text-font": ["Arial", "sans-serif"],
        "text-size": ["interpolate", ["linear"], ["zoom"], 12, 10, 15, 13],
        "text-letter-spacing": 0.17,
        "text-padding": 10,
      },
      paint: {
        "text-color": dark ? "#d7ddce" : "#737669",
        "text-halo-color": ground,
        "text-halo-width": 2,
      },
    },
  ];
  return {
    version: 8,
    sources: Object.fromEntries(
      [
        "context",
        "places",
        "parks",
        "streets",
        "buildings",
        "shadows",
        "route",
        "track",
        "completed",
      ].map((id) => [
        id,
        {
          type: "geojson",
          data: id === "context" || id === "places" ? context : empty,
        },
      ]),
    ),
    layers,
  };
}
function setData(map: GLMap, id: string, data: FeatureCollection) {
  return (map.getSource(id) as GeoJSONSource | undefined)?.setData(data);
}
function markFirstFrame(map: GLMap, name: string) {
  if (performance.getEntriesByName(name).length) return;
  map.once("render", () => {
    if (!performance.getEntriesByName(name).length) performance.mark(name);
  });
  map.triggerRepaint();
}
function marker(kind: string, label: string) {
  const el = document.createElement("span");
  el.className = "map-marker " + kind;
  el.title = label;
  el.setAttribute("aria-label", label);
  return el;
}
interface Props {
  contextUrl?: string;
  dark: boolean;
  at: string;
  start: Coord;
  destination: Coord | null;
  route: Route | null;
  run: RunMapState | null;
  pick: string | null;
  active: boolean;
  onPick: (p: Coord) => void;
  onSolar: (s: Solar | null) => void;
  onInspect: (s: Segment) => void;
  onLocate: (p: Coord) => void;
}
export default function MapView(p: Props) {
  const host = useRef<HTMLDivElement>(null),
    map = useRef<GLMap | null>(null),
    current = useRef(p);
  const [epoch, setEpoch] = useState(0),
    [viewport, setViewport] = useState(""),
    [pitch, setPitch] = useState(false);
  const [panel, setPanel] = useState(false),
    [visible, setVisible] = useState({
      buildings: true,
      shadows: true,
      route: true,
    });
  const [errors, setErrors] = useState({ map: "", shadows: "", location: "" }),
    [feature, setFeature] = useState(""),
    [gps, setGps] = useState<Coord | null>(null);
  current.current = p;
  useEffect(() => {
    if (!host.current) return;
    let m: GLMap;
    try {
      m = new GLMap({
        container: host.current,
        style: style(p.dark),
        center: map.current?.getCenter() ?? startPoint,
        zoom: 15.35 + Math.max(0, Math.log2(host.current.clientWidth / 1150)),
        minZoom: 12.5,
        maxZoom: 19,
        attributionControl: false,
        canvasContextAttributes: { antialias: true },
      });
    } catch {
      setErrors((v) => ({
        ...v,
        map: "Interactive map requires WebGL. Saved routes and GPX export remain available.",
      }));
      return;
    }
    map.current = m;
    const change = () => {
      if (current.current.active) return;
      const b = m.getBounds();
      setViewport(
        [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]
          .map((x) => x.toFixed(5))
          .join(","),
      );
    };
    m.on("load", () => {
      setEpoch((x) => x + 1);
      change();
    });
    m.on("moveend", change);
    m.on("click", (e) => {
      if (current.current.pick) {
        current.current.onPick([e.lngLat.lng, e.lngLat.lat]);
        return;
      }
      const f = m.queryRenderedFeatures(e.point, {
        layers: ["route-line", "buildings", "extrusions"],
      })[0];
      if (f?.layer.id === "route-line") {
        const seg = current.current.route?.segments[Number(f.properties.index)];
        if (seg) current.current.onInspect(seg);
      } else if (f) {
        setFeature(
          `${f.properties.name || "Building"} · ${Number(f.properties.height_m).toFixed(1)} m · ${f.properties.height_source} height`,
        );
      } else setFeature("");
    });
    m.addControl(
      new ScaleControl({ unit: "metric", maxWidth: 80 }),
      "bottom-left",
    );
    const resize = new ResizeObserver(() => m.resize());
    resize.observe(host.current);
    return () => {
      resize.disconnect();
      m.remove();
      map.current = null;
    };
  }, [p.dark]);
  useEffect(() => {
    const m = map.current;
    if (!epoch || !p.contextUrl || !m) return;
    (m.getSource("context") as GeoJSONSource | undefined)?.setData(
      p.contextUrl,
    );
  }, [p.contextUrl, epoch]);

  useEffect(() => {
    if (!viewport || !epoch) return;
    const ctrl = new AbortController();
    const m = map.current;
    const t = setTimeout(async () => {
      try {
        const data = await api<Record<string, FeatureCollection>>(
          "map?" + new URLSearchParams({ bbox: viewport }),
          { signal: ctrl.signal },
        );
        if (ctrl.signal.aborted || !m) return;
        await Promise.all(
          ["parks", "streets", "buildings", "places"].map((key) =>
            setData(m, key, data[key] || empty),
          ),
        );
        if (ctrl.signal.aborted) return;
        markFirstFrame(m, "apollorun-map-first-frame");
        setErrors((v) => ({ ...v, map: "" }));
      } catch (e) {
        if (!ctrl.signal.aborted)
          setErrors((v) => ({
            ...v,
            map: navigator.onLine
              ? String(e).replace("Error: ", "")
              : "Offline map context",
          }));
      }
    }, 80);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [viewport, epoch]);
  useEffect(() => {
    if (!viewport || !epoch) return;
    const ctrl = new AbortController(),
      m = map.current;
    const timeout = setTimeout(async () => {
      try {
        const d = await api<{
          shadows: FeatureCollection;
          solar: Solar;
          display_limited: boolean;
          coverage_uncertain: boolean;
        }>("shadows?" + new URLSearchParams({ bbox: viewport, at: p.at }), {
          signal: ctrl.signal,
        });
        if (ctrl.signal.aborted || !m) return;
        await setData(m, "shadows", d.shadows);
        if (ctrl.signal.aborted) return;
        markFirstFrame(m, "apollorun-shadows-first-frame");
        current.current.onSolar(d.solar);
        setErrors((v) => ({
          ...v,
          shadows: d.display_limited
            ? "Zoom in for building shadows."
            : d.coverage_uncertain
              ? "Shadow coverage is incomplete near the extract boundary."
              : "",
        }));
      } catch (e) {
        if (!ctrl.signal.aborted) {
          if (m) setData(m, "shadows", empty);
          current.current.onSolar(null);
          setErrors((v) => ({
            ...v,
            shadows: navigator.onLine
              ? String(e).replace("Error: ", "")
              : "Shadow simulation unavailable offline",
          }));
        }
      }
    }, 180);
    return () => {
      clearTimeout(timeout);
      ctrl.abort();
    };
  }, [epoch, viewport, p.at]);
  useEffect(() => {
    const m = map.current;
    if (!m || !epoch) return;
    for (const k of Object.keys(groupIds) as LayerToggle[])
      for (const id of groupIds[k])
        if (m.getLayer(id))
          m.setLayoutProperty(
            id,
            "visibility",
            visible[k] && (id !== "extrusions" || pitch) ? "visible" : "none",
          );
    m.easeTo({ pitch: pitch ? 52 : 0, duration: 420 });
  }, [visible, pitch, epoch]);
  useEffect(() => {
    const m = map.current;
    if (!m || !epoch) return;
    setData(m, "route", {
      type: "FeatureCollection",
      features: (p.route?.segments || []).map((s, index) => ({
        type: "Feature",
        properties: { sun: s.sun ?? -1, night: s.night ?? false, index },
        geometry: s.geometry,
      })),
    });
    if (!p.route) return;
    const coords = p.route.geometry.coordinates;
    const xs = coords.map((c) => c[0]),
      ys = coords.map((c) => c[1]);
    m.fitBounds(
      [
        [Math.min(...xs), Math.min(...ys)],
        [Math.max(...xs), Math.max(...ys)],
      ],
      {
        padding: {
          top: 65,
          left: 45,
          right: 45,
          bottom: window.innerWidth > 800 ? 170 : 65,
        },
        maxZoom: 16,
        duration: 500,
      },
    );
  }, [p.route, epoch]);
  useEffect(() => {
    const m = map.current;
    if (!m || !epoch) return;
    const markers = [
      new Marker({ element: marker("start", "Starting point") })
        .setLngLat(p.start)
        .addTo(m),
    ];
    if (p.destination)
      markers.push(
        new Marker({ element: marker("end", "Destination") })
          .setLngLat(p.destination)
          .addTo(m),
      );
    return () => {
      markers.forEach((x) => x.remove());
    };
  }, [p.start, p.destination, epoch]);
  useEffect(() => {
    const m = map.current,
      pos = p.run?.position ?? gps;
    if (!m || !epoch) return;
    const lines = p.run?.track || [];
    setData(m, "track", {
      type: "FeatureCollection",
      features: lines
        .filter((c) => c.length > 1)
        .map((coordinates) => ({
          type: "Feature",
          geometry: { type: "LineString", coordinates },
          properties: {},
        })),
    });
    setData(m, "completed", {
      type: "FeatureCollection",
      features: (p.run?.route?.segments || [])
        .filter((s) => s.end_m <= (p.run?.progressM ?? 0))
        .map((s) => ({
          type: "Feature",
          geometry: s.geometry,
          properties: {},
        })),
    });
    if (!pos) return;
    const pin = new Marker({ element: marker("gps", "GPS location") })
      .setLngLat(pos)
      .addTo(m);
    if (p.run?.follow && p.active) m.easeTo({ center: pos, duration: 350 });
    return () => {
      pin.remove();
    };
  }, [p.run, gps, p.active, epoch]);
  const locate = () => {
    if (!navigator.geolocation) {
      setErrors((v) => ({ ...v, location: "Geolocation is unavailable." }));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const pos: Coord = [coords.longitude, coords.latitude];
        setGps(pos);
        map.current?.easeTo({ center: pos, zoom: 16 });
        p.onLocate(pos);
        setErrors((v) => ({ ...v, location: "" }));
      },
      (e) => setErrors((v) => ({ ...v, location: e.message })),
      { enableHighAccuracy: true, timeout: 15000 },
    );
  };
  return (
    <>
      <div
        className={"map-canvas" + (p.pick ? " choosing" : "")}
        ref={host}
        aria-label="Interactive Athens sunlight map"
      />
      <div className="map-tools">
        <button
          title="Toggle 3D buildings"
          aria-pressed={pitch}
          onClick={() => setPitch(!pitch)}
        >
          <Box size={17} />
          {pitch ? "2D" : "3D"}
        </button>
        <button
          title="Map layers"
          aria-expanded={panel}
          onClick={() => setPanel(!panel)}
        >
          <Layers3 size={17} />
          <span>Layers</span>
        </button>
      </div>
      {panel && (
        <div className="layer-panel">
          <strong>Map layers</strong>
          {(Object.keys(visible) as LayerToggle[]).map((k) => (
            <button
              key={k}
              aria-pressed={visible[k]}
              onClick={() => setVisible({ ...visible, [k]: !visible[k] })}
            >
              <span>{k}</span>
              {visible[k] && <Check size={16} />}
            </button>
          ))}
        </div>
      )}
      <div className="map-navigation">
        <button
          title="North up"
          onClick={() => map.current?.easeTo({ bearing: 0 })}
        >
          <Navigation2 size={18} />
        </button>
        <div>
          <button title="Zoom in" onClick={() => map.current?.zoomIn()}>
            <Plus size={18} />
          </button>
          <button title="Zoom out" onClick={() => map.current?.zoomOut()}>
            <Minus size={18} />
          </button>
        </div>
        <button title="Locate me" onClick={locate}>
          <Crosshair size={18} />
        </button>
        <button
          title="Return to starting point"
          onClick={() => map.current?.easeTo({ center: p.start, zoom: 15 })}
        >
          <Scan size={17} />
        </button>
      </div>
      {(p.pick || feature || Object.values(errors).some(Boolean)) && (
        <div className="map-message" role="status">
          {p.pick
            ? "Tap the map to set " + p.pick
            : feature || errors.location || errors.map || errors.shadows}
          {feature && (
            <button
              title="Close building details"
              onClick={() => setFeature("")}
            >
              <X size={14} />
            </button>
          )}
        </div>
      )}
      <div className="map-credit">
        <a
          href="https://www.openstreetmap.org/copyright"
          target="_blank"
          rel="noreferrer"
        >
          © OpenStreetMap contributors
        </a>
        <span>·</span>
        <a href="https://eubucco.com/" target="_blank" rel="noreferrer">
          EUBUCCO
        </a>
      </div>
    </>
  );
}
