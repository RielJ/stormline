import type { HeatmapResponse, PlanRequest, PlanResponse } from "@/shared/api/types";
import { tripToSearch } from "@/features/trip-form/url-trip";

/**
 * Recorded Trips saved in this browser: each Trip plan of the user's own that planned, and its
 * Heatmap once that arrives, kept in IndexedDB (one is 0.5-1 MB, too much for localStorage).
 * Planning the same request again (a Recent trip, a reload, a shared link opened twice)
 * replays the recording instead of calling the API. Recent trips owns the list: a recording
 * whose Recent trip was removed or dropped off the list is deleted (`pruneRecordings`).
 *
 * Every failure (no IndexedDB, quota, a blocked database) reads as "no recording", so the
 * Trip plans live as it would without this module.
 */

/** One saved Recorded Trip. `heatmap` stays null until the Heatmap query brings it. */
type TripRecording = {
  key: string;
  planId: string;
  savedAt: number;
  plan: PlanResponse;
  heatmap: HeatmapResponse | null;
};

const DB_NAME = "stormline";
const DB_VERSION = 1;
const STORE = "trip-recordings";
const BY_PLAN_ID = "planId";

/** The key of a request: its URL search with the parameters sorted, Departure time included. */
export function recordingKey(request: PlanRequest): string {
  return searchKey(tripToSearch(request));
}

/** The recording key of a Recent trip's saved search (the same form `recordingKey` makes). */
export function searchKey(search: string): string {
  const params = new URLSearchParams(search);
  params.sort();
  return params.toString();
}

let opened: Promise<IDBDatabase> | null = null;

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.addEventListener("success", () => resolve(req.result));
    req.addEventListener("error", () => reject(req.error));
  });
}

function openDatabase(): Promise<IDBDatabase> {
  opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is unavailable"));
      return;
    }
    const open = indexedDB.open(DB_NAME, DB_VERSION);
    open.addEventListener("upgradeneeded", () => {
      const store = open.result.createObjectStore(STORE, { keyPath: "key" });
      store.createIndex(BY_PLAN_ID, "planId");
    });
    open.addEventListener("success", () => resolve(open.result));
    open.addEventListener("error", () => reject(open.error));
    open.addEventListener("blocked", () => reject(new Error("IndexedDB is blocked")));
  }).catch((error: unknown) => {
    opened = null;
    throw error;
  });
  return opened;
}

async function withStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => Promise<T>,
): Promise<T | null> {
  try {
    const db = await openDatabase();
    return await run(db.transaction(STORE, mode).objectStore(STORE));
  } catch {
    return null;
  }
}

/** The Recorded Trip of exactly this request, or null when none is saved. */
export async function findRecording(
  req: PlanRequest,
): Promise<{ plan: PlanResponse; heatmap: HeatmapResponse | null } | null> {
  const found = await withStore("readonly", (store) =>
    request<TripRecording | undefined>(store.get(recordingKey(req))),
  );
  return found ? { plan: found.plan, heatmap: found.heatmap } : null;
}

/** Saves a Trip plan that just planned live, under its request. Its Heatmap comes later. */
export async function recordPlan(req: PlanRequest, plan: PlanResponse): Promise<void> {
  await withStore("readwrite", async (store) => {
    const key = recordingKey(req);
    const known = await request<TripRecording | undefined>(store.get(key));
    // A replayed plan is already saved with its Heatmap: keep that Heatmap.
    const heatmap = known?.planId === plan.plan_id ? known.heatmap : null;
    const recording: TripRecording = {
      key,
      planId: plan.plan_id,
      savedAt: Date.now(),
      plan,
      heatmap,
    };
    await request(store.put(recording));
  });
}

/** Adds a Heatmap to the saved Trip plan it belongs to; nothing when that plan is not saved. */
export async function recordHeatmap(planId: string, heatmap: HeatmapResponse): Promise<void> {
  await withStore("readwrite", async (store) => {
    const known = await request<TripRecording | undefined>(store.index(BY_PLAN_ID).get(planId));
    if (known) await request(store.put({ ...known, heatmap }));
  });
}

/** Deletes every recording whose key is not in `keep` (the listed Recent trips). */
export async function pruneRecordings(keep: ReadonlySet<string>): Promise<void> {
  await withStore("readwrite", async (store) => {
    const keys = await request(store.getAllKeys());
    await Promise.all(
      keys
        .filter((key) => typeof key !== "string" || !keep.has(key))
        .map((key) => request(store.delete(key))),
    );
  });
}
