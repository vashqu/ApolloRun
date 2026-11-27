import { useEffect, useState } from "react";
import { Pause, Play, Sunrise, Sunset } from "lucide-react";
import { api, clockTime, type Solar } from "./types";
export function minuteOf(t: string) {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}
export function toTime(m: number) {
  return (
    String(Math.floor(m / 60)).padStart(2, "0") +
    ":" +
    String(m % 60).padStart(2, "0")
  );
}
export default function SolarTimeline({
  date,
  time,
  solar,
  onTime,
}: {
  date: string;
  time: string;
  solar: Solar | null;
  onTime: (s: string) => void;
}) {
  const [samples, setSamples] = useState<{ time: string; elevation: number }[]>(
      [],
    ),
    [play, setPlay] = useState(false);
  useEffect(() => {
    const ctrl = new AbortController();
    api<{ samples: typeof samples }>("daylight?date=" + date, {
      signal: ctrl.signal,
    })
      .then((d) => setSamples(d.samples))
      .catch(() => {
        if (!ctrl.signal.aborted) setSamples([]);
      });
    return () => ctrl.abort();
  }, [date]);
  useEffect(() => {
    if (!play) return;
    const t = setTimeout(
      () => onTime(toTime((minuteOf(time) + 15) % 1440)),
      1450,
    );
    return () => clearTimeout(t);
  }, [play, time, onTime]);
  const rise = clockTime(solar?.sunrise ?? null),
    set = clockTime(solar?.sunset ?? null);
  const minutes = minuteOf(time),
    lo = Math.min(360, minutes),
    hi = Math.max(1200, minutes),
    pct = ((minutes - lo) / (hi - lo)) * 100;
  const visible = samples.filter(
    (s) => minuteOf(s.time) >= lo && minuteOf(s.time) <= hi,
  );
  const points = visible.map((s) => [
    ((minuteOf(s.time) - lo) / (hi - lo)) * 1000,
    42 - (Math.max(0, s.elevation) / 90) * 40,
  ]);
  const curve = points
    .map(([x, y], i) => (i ? "L" : "M") + x.toFixed(1) + " " + y.toFixed(1))
    .join(" ");
  return (
    <section className="timeline" aria-label="Sunlight timeline">
      <div className="timeline-top">
        <h2>Daylight</h2>
        <div className="rise-set">
          <span>
            <Sunrise aria-label="Sunrise" size={15} />
            {rise}
          </span>
          <span>
            <Sunset aria-label="Sunset" size={15} />
            {set}
          </span>
        </div>
        <button
          className="play"
          aria-label={play ? "Pause sun animation" : "Play sun animation"}
          onClick={() => setPlay(!play)}
        >
          {play ? <Pause size={13} /> : <Play size={13} />}
          <span>{play ? "Pause" : "Play"}</span>
        </button>
      </div>
      <div className="timeline-track">
        <svg
          viewBox="0 0 1000 44"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="day" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="#ecc567" stopOpacity=".58" />
              <stop offset="1" stopColor="#ecc567" stopOpacity=".13" />
            </linearGradient>
          </defs>
          {curve && (
            <>
              <path d={curve + " L1000 43 L0 43 Z"} fill="url(#day)" />
              <path
                d={curve}
                fill="none"
                stroke="#d6a63a"
                strokeWidth="1.5"
                vectorEffect="non-scaling-stroke"
              />
            </>
          )}
        </svg>
        <div className="timeline-cursor" style={{ left: pct + "%" }}>
          <b>{time}</b>
        </div>
        <input
          aria-label="Sun timeline time"
          type="range"
          min={lo}
          max={hi}
          step="1"
          value={minutes}
          onChange={(e) => {
            setPlay(false);
            onTime(toTime(Number(e.target.value)));
          }}
        />
      </div>
      <div className="ticks">
        {[lo, (lo + hi) / 2, hi].map((n) => (
          <span key={n}>{toTime(Math.round(n))}</span>
        ))}
      </div>
    </section>
  );
}
