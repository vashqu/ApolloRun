import type { Route } from "./types";
import type { Fix, Match } from "./gps";

export interface RouteRecord {
  id: string;
  route: Route;
  savedAt: number;
}
export interface RunMeta {
  id: string;
  name: string;
  status: "running" | "paused" | "finished";
  started: number;
  checkpoint: number;
  activeMs: number;
  distanceM: number;
  sequence: number;
  section: number;
  revision: number;
  match: Match;
}
export interface Activity {
  meta: RunMeta;
  route: Route | null;
  track: Fix[][];
}
type Sample = { run: string; n: number; section: number; fix: Fix };
let opening: Promise<IDBDatabase> | undefined;

function open() {
  if (!opening)
    opening = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("heliorun-fieldbook", 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        db.createObjectStore("routes", { keyPath: "id" });
        db.createObjectStore("runs", { keyPath: "id" });
        db.createObjectStore("samples", { keyPath: ["run", "n"] });
        db.createObjectStore("plans");
        db.createObjectStore("settings");
      };
      request.onerror = () => {
        opening = undefined;
        reject(request.error);
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          opening = undefined;
        };
        resolve(db);
      };
    });
  return opening;
}

async function transact(
  stores: string[],
  mode: IDBTransactionMode,
  apply: (tx: IDBTransaction) => void,
) {
  const db = await open();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    tx.oncomplete = () => resolve();
    tx.onabort = () =>
      reject(
        tx.error ??
          new Error("Session changed in another tab. Reopen Run to recover."),
      );
    tx.onerror = () => reject(tx.error);
    apply(tx);
  });
}
async function read<T>(
  store: string,
  op: (s: IDBObjectStore) => IDBRequest<T>,
) {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const request = op(db.transaction(store).objectStore(store));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
const changed = () => window.dispatchEvent(new Event("apollorun-library"));
export async function saveRoute(route: Route) {
  await transact(["routes"], "readwrite", (tx) =>
    tx.objectStore("routes").put({ id: route.id, route, savedAt: Date.now() }),
  );
  changed();
}
export async function listRoutes(): Promise<RouteRecord[]> {
  const records = await read<RouteRecord[]>("routes", (s) => s.getAll());
  return records.sort((a, b) => b.savedAt - a.savedAt);
}
export async function deleteRoute(id: string) {
  await transact(["routes"], "readwrite", (tx) =>
    tx.objectStore("routes").delete(id),
  );
  changed();
}
export async function duplicateRoute(route: Route) {
  return saveRoute({
    ...route,
    id: crypto.randomUUID(),
    name: route.name + " (copy)",
  });
}
export function getPreference<T>(key: string): Promise<T | undefined> {
  return read("settings", (s) => s.get("pref:" + key));
}
export function setPreference<T>(key: string, value: T) {
  return transact(["settings"], "readwrite", (tx) =>
    tx.objectStore("settings").put(value, "pref:" + key),
  );
}
const samplesFor = (id: string) =>
  IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]);
export async function loadActivity(id: string): Promise<Activity | null> {
  const db = await open();
  const tx = db.transaction(["runs", "plans", "samples"]);
  const requests = [
    tx.objectStore("runs").get(id),
    tx.objectStore("plans").get(id),
    tx.objectStore("samples").getAll(samplesFor(id)),
  ];
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
  const meta = requests[0].result as RunMeta | undefined;
  if (!meta) return null;
  const track: Fix[][] = [];
  let lastSection = -1;
  for (const sample of requests[2].result as Sample[]) {
    if (sample.section !== lastSection) {
      track.push([]);
      lastSection = sample.section;
    }
    track[track.length - 1].push(sample.fix);
  }
  return { meta, route: requests[1].result ?? null, track };
}
export async function getDraft() {
  const id = await read<string | undefined>("settings", (s) =>
    s.get("activeRun"),
  );
  return id ? loadActivity(id) : null;
}
export async function listActivities(): Promise<RunMeta[]> {
  const items = await read<RunMeta[]>("runs", (s) => s.getAll());
  return items
    .filter((a) => a.status === "finished")
    .sort((a, b) => b.started - a.started);
}
export async function startActivity(route: Route | null): Promise<Activity> {
  const now = Date.now(),
    id = crypto.randomUUID();
  const meta: RunMeta = {
    id,
    started: now,
    checkpoint: now,
    name: route?.name ?? "Open run",
    status: "running",
    activeMs: 0,
    distanceM: 0,
    sequence: 0,
    section: 0,
    revision: 0,
    match: { progressM: 0, segment: 0, confident: false, offRoute: false },
  };
  await transact(["settings", "runs", "plans"], "readwrite", (tx) => {
    const settings = tx.objectStore("settings");
    const request = settings.get("activeRun");
    request.onsuccess = () => {
      if (request.result) {
        tx.abort();
        return;
      }
      settings.put(id, "activeRun");
      tx.objectStore("runs").put(meta);
      tx.objectStore("plans").put(route, id);
    };
  });
  return { meta, route, track: [] };
}
/** Atomically append the sample and checkpoint. Revision rejects stale concurrent writers. */
export async function checkpoint(
  before: RunMeta,
  after: RunMeta,
  fix?: Fix,
  replacement?: Route,
) {
  after.revision = before.revision + 1;
  await transact(
    ["settings", "runs", "samples", "plans"],
    "readwrite",
    (tx) => {
      const runs = tx.objectStore("runs");
      const current = runs.get(before.id);
      current.onsuccess = () => {
        if (
          current.result?.revision !== before.revision ||
          current.result.status === "finished"
        ) {
          tx.abort();
          return;
        }
        runs.put(after);
        if (fix)
          tx.objectStore("samples").add({
            run: after.id,
            n: after.sequence,
            section: after.section,
            fix,
          });
        if (replacement) tx.objectStore("plans").put(replacement, after.id);
        if (after.status === "finished")
          tx.objectStore("settings").delete("activeRun");
      };
    },
  );
  if (after.status === "finished") changed();
}
export async function deleteActivity(id: string) {
  await transact(["runs", "samples", "plans"], "readwrite", (tx) => {
    const runs = tx.objectStore("runs");
    const current = runs.get(id);
    current.onsuccess = () => {
      if (current.result?.status !== "finished") {
        tx.abort();
        return;
      }
      runs.delete(id);
      tx.objectStore("samples").delete(samplesFor(id));
      tx.objectStore("plans").delete(id);
    };
  });
  changed();
}
export async function duplicateActivity(id: string) {
  const a = await loadActivity(id);
  if (!a || a.meta.status !== "finished")
    throw new Error("Recorded activity could not be opened.");
  const newId = crypto.randomUUID();
  await transact(["runs", "samples", "plans"], "readwrite", (tx) => {
    tx.objectStore("runs").put({
      ...a.meta,
      id: newId,
      name: a.meta.name + " (copy)",
    });
    tx.objectStore("plans").put(a.route, newId);
    let n = 0;
    a.track.forEach((s, section) =>
      s.forEach((fix) =>
        tx.objectStore("samples").add({ run: newId, n: ++n, section, fix }),
      ),
    );
  });
  changed();
}
