export type Coord = [number, number];
export interface LineString {
  type: "LineString";
  coordinates: Coord[];
}
export interface Segment {
  edge_id: string;
  geometry: LineString;
  name: string;
  length_m: number;
  start_m: number;
  end_m: number;
  arrival: string;
  night?: boolean;
  shade: number | null;
  sun: number | null;
  elevation_start_m: number | null;
  elevation_end_m: number | null;
  park: boolean;
}
export interface Route {
  elevation_reliable?: boolean;
  elevation_source?: string | null;
  course_name?: string;
  plan?: Settings;
  id: string;
  name: string;
  geometry: LineString;
  segments: Segment[];
  stats: {
    night_pct?: number;
    distance_m: number;
    duration_s: number;
    shade_pct: number;
    sun_pct: number;
    unknown_pct: number;
    shade_s: number;
    sun_s: number;
    gain_m: number | null;
    loss_m: number | null;
    park_pct: number;
    repeat_pct: number;
  };
  warnings: string[];
}
export interface City {
  context_url?: string;
  id: string;
  name: string;
  center: Coord;
  bounds: [number, number, number, number];
  timezone: string;
  quality: Record<string, unknown>;
}
export interface Solar {
  azimuth: number;
  elevation: number;
  sunrise: string | null;
  sunset: string | null;
  night: boolean;
}
export type Mode = "shade" | "sun" | "balanced" | "ignore";
export interface Settings {
  fold?: number;
  start: Coord;
  startName: string;
  destination: Coord | null;
  kind: "loop" | "point";
  distance_km: number;
  pace_min_km: number;
  date: string;
  time: string;
  mode: Mode;
  prefer_parks: boolean;
  avoid_stairs: boolean;
  avoid_unpaved: boolean;
  minimize_repeats: boolean;
  max_gain_m: number | null;
  weights: {
    sunlight: number;
    elevation: number;
    quality: number;
    distance: number;
  };
}
export const startPoint: Coord = [23.7348, 37.9755];
export const initialSettings: Settings = {
  start: startPoint,
  startName: "Syntagma Square",
  destination: null,
  kind: "loop",
  distance_km: 5,
  pace_min_km: 6,
  date: new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Athens",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date()),
  time: "09:00",
  mode: "shade",
  prefer_parks: true,
  avoid_stairs: false,
  avoid_unpaved: false,
  minimize_repeats: true,
  max_gain_m: null,
  weights: { sunlight: 3, elevation: 1, quality: 1, distance: 3 },
};
export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch("/api/" + path, init);
  if (!response.ok) {
    let detail: unknown;
    try {
      detail = (await response.json()).detail;
    } catch {
      /* May be an offline proxy response. */
    }
    throw new Error(
      typeof detail === "string"
        ? detail
        : `Request failed (${response.status}).`,
    );
  }
  return response.json();
}
export function clockTime(iso: string | null, timeZone = "Europe/Athens") {
  return iso
    ? new Intl.DateTimeFormat("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
        timeZone,
      }).format(new Date(iso))
    : "—";
}
