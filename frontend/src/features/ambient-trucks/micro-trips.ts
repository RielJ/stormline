// Pure micro-trip simulation: no DOM, no map. Positions are Web Mercator world units (0..1,
// y down), so a path keeps its shape at every zoom; screen pixels come in through `zoom`.
import { between, createRandom, TONES, type LonLat, type Random, type Tone } from "./fleet.ts";

export type World = { x: number; y: number };

/** MapLibre's world size at zoom 0, in pixels (512 px tiles). */
const TILE_PX = 512;
const MAX_LAT = 85.051129;

export function worldPx(zoom: number): number {
  return TILE_PX * 2 ** zoom;
}

export function toWorld([lon, lat]: LonLat): World {
  const clamped = Math.max(-MAX_LAT, Math.min(MAX_LAT, lat));
  const sin = Math.sin((clamped * Math.PI) / 180);
  return {
    x: (lon + 180) / 360,
    y: 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI),
  };
}

export function toLonLat({ x, y }: World): [number, number] {
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;
  return [x * 360 - 180, lat];
}

/** A stretch of road a micro-trip may use (already clear of obstacles), in world units. */
export type SpawnPath = readonly World[];

/** How one fleet behaves (idle or static); `AMBIENT_TIMING` holds the app's two. */
export type TripsConfig = {
  max: number;
  firstSpawnMs: readonly [number, number];
  respawnMs: readonly [number, number];
  driveMs: readonly [number, number];
  speedPx: readonly [number, number];
};

export type TripMotion = {
  /** Per-trip fade in and out, in ms. */
  fadeMs: number;
  /** The fade's ease, from `shared/motion/easing.ts`. */
  ease: (t: number) => number;
  /** Half the drawn fragment: about 25 px of route ahead of and behind the marker. */
  fragmentPx: number;
  /** Reduced motion: trips stand still where they spawn and stay until retired. */
  still: boolean;
};

export const FRAGMENT_PX = 25;

type Trip = {
  id: number;
  tone: Tone;
  /** The trip's road, in driving order. */
  path: World[];
  /** Cumulative world length at each point of `path`. */
  cum: number[];
  /** Where the marker starts along `path`, in world units. */
  start: number;
  /** World units per ms (fixed at spawn, so the trip stays on its reserved stretch). */
  speed: number;
  bornAt: number;
  /** When it has faded out; Infinity for a still trip until it is retired. */
  endsAt: number;
  /** How long its fade out lasts (shorter when the whole fleet leaves). */
  fadeOutMs: number;
};

type Slot = { trip: Trip | null; spawnAt: number };

export type StepView = {
  zoom: number;
  paths: readonly SpawnPath[];
  /** True for a stretch that drives through a weather pocket; those are preferred. */
  prefers?: (stretch: readonly World[]) => boolean;
  /** The camera is moving: trips already live keep going, but nothing new spawns. */
  paused?: boolean;
};

export type TripFeatureProps = {
  kind: "behind" | "ahead" | "truck";
  tone: Tone;
  opacity: number;
  /** Degrees clockwise from north. */
  bearing: number;
};

export type TripFeature = GeoJSON.Feature<GeoJSON.Point | GeoJSON.LineString, TripFeatureProps>;

export type MicroTrips = {
  /** Frees finished trips and spawns into empty slots whose time has come. */
  step(now: number, view: StepView): void;
  /** Live trips: fading in, driving or fading out. */
  count(): number;
  /** Bumped whenever a trip spawns, is retired or is freed. */
  version(): number;
  /** The fragments and markers at `now`, opacity scaled by `layerOpacity`. */
  features(now: number, zoom: number, layerOpacity: number): TripFeature[];
  /** Each live trip's id and the stretch it has still to cover (fragment included). */
  remaining(now: number, zoom: number): { id: number; stretch: World[] }[];
  /**
   * Refills the fleet quickly: every empty slot, and every slot freed within `ms`, spawns after
   * a short staggered delay instead of the usual respawn wait. The usual cadence resumes after.
   */
  refill(now: number, ms: number): void;
  /** Starts fading these trips out now, over `fadeMs` (the per-trip fade by default). */
  retire(ids: readonly number[], now: number, fadeMs?: number): void;
  /** Retires every trip over `fadeMs` and never spawns again. */
  drain(now: number, fadeMs: number): void;
};

const lengthOf = (a: World, b: World) => Math.hypot(b.x - a.x, b.y - a.y);

function cumulative(path: readonly World[]): number[] {
  const cum = [0];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    cum.push((cum[i - 1] ?? 0) + (a && b ? lengthOf(a, b) : 0));
  }
  return cum;
}

const totalOf = (cum: readonly number[]) => cum[cum.length - 1] ?? 0;

/** The point `d` world units along `path`, clamped to its ends, and the index after it. */
function at(path: readonly World[], cum: readonly number[], d: number): { p: World; i: number } {
  const first = path[0] ?? { x: 0, y: 0 };
  const t = Math.max(0, Math.min(totalOf(cum), d));
  let i = 1;
  while (i < path.length - 1 && (cum[i] ?? 0) < t) i++;
  const a = path[i - 1] ?? first;
  const b = path[i] ?? a;
  const span = (cum[i] ?? 0) - (cum[i - 1] ?? 0);
  const f = span > 0 ? (t - (cum[i - 1] ?? 0)) / span : 0;
  return { p: { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f }, i };
}

/** The part of `path` between world distances `from` and `to`. */
export function slice(
  path: readonly World[],
  cum: readonly number[],
  from: number,
  to: number,
): World[] {
  const a = at(path, cum, from);
  const b = at(path, cum, to);
  const inner: World[] = [];
  for (let k = a.i; k < b.i; k++) {
    const p = path[k];
    if (p && (cum[k] ?? 0) > from) inner.push(p);
  }
  return [a.p, ...inner, b.p];
}

function bearingOf(a: World, b: World): number {
  const deg = (Math.atan2(b.x - a.x, a.y - b.y) * 180) / Math.PI;
  return (deg + 360) % 360;
}

const line = (points: readonly World[], props: TripFeatureProps): TripFeature => ({
  type: "Feature",
  properties: props,
  geometry: { type: "LineString", coordinates: points.map(toLonLat) },
});

function pickTone(random: Random): Tone {
  return TONES[Math.floor(random() * TONES.length)] ?? TONES[0];
}

/**
 * A fleet of at most `config.max` micro-trips, one per slot. A slot spawns a trip on a random
 * clear stretch of road, the trip fades in, drives a little, fades out, and the slot waits
 * `respawnMs` before spawning again. Deterministic for a seed. Under `motion.still` a trip
 * stays where it spawned until it is retired.
 */
export function createMicroTrips({
  seed,
  config,
  motion,
  now,
}: {
  seed: number;
  config: TripsConfig;
  motion: TripMotion;
  /** The fleet's start; no trip spawns before it. */
  now: number;
}): MicroTrips {
  const random = createRandom(seed);
  let nextId = 1;
  let changes = 0;
  let draining = false;
  /** While `now < burst.until`, a freed slot respawns within a short stagger, not `respawnMs`. */
  let burst = { until: -Infinity, ms: 0 };
  const slots: Slot[] = Array.from({ length: config.max }, () => ({
    trip: null,
    spawnAt: motion.still ? now : now + between(random, config.firstSpawnMs),
  }));

  function spawn(time: number, view: StepView): Trip | null {
    const scale = worldPx(view.zoom);
    const frag = motion.fragmentPx / scale;
    const speedPx = motion.still ? 0 : between(random, config.speedPx);
    const driveMs = motion.still ? 0 : between(random, config.driveMs);
    const lifeMs = driveMs + 2 * motion.fadeMs;
    const travel = motion.still ? 0 : ((speedPx / scale) * lifeMs) / 1000;
    const need = 2 * frag + travel;

    const usable = view.paths
      .map((path) => ({ path, cum: cumulative(path) }))
      .filter(({ cum }) => totalOf(cum) >= need);
    if (usable.length === 0) return null;
    // Longer stretches get more trips, so trucks spread along the roads.
    const weights = usable.map(({ cum }) => totalOf(cum) - need + frag);
    const totalWeight = weights.reduce((sum, w) => sum + w, 0);

    const candidate = () => {
      let pick = random() * totalWeight;
      let index = 0;
      while (index < usable.length - 1 && pick > (weights[index] ?? 0)) {
        pick -= weights[index] ?? 0;
        index++;
      }
      const chosen = usable[index] ?? usable[0];
      const forward = random() < 0.5;
      const base = chosen?.path ?? [];
      const path = forward ? [...base] : base.toReversed();
      const cum = cumulative(path);
      const start = frag + random() * (totalOf(cum) - need);
      return { path, cum, start };
    };

    // Prefer a stretch through a weather pocket, but not always: some trucks stay dry.
    let chosen = candidate();
    const prefers = view.prefers;
    if (prefers && random() < 0.75) {
      for (let tries = 0; tries < 8; tries++) {
        const stretch = slice(chosen.path, chosen.cum, chosen.start - frag, chosen.start + travel);
        if (prefers(stretch)) break;
        chosen = candidate();
      }
    }
    return {
      id: nextId++,
      tone: pickTone(random),
      path: chosen.path,
      cum: chosen.cum,
      start: chosen.start,
      speed: speedPx / scale / 1000,
      bornAt: time,
      endsAt: motion.still ? Infinity : time + lifeMs,
      fadeOutMs: motion.fadeMs,
    };
  }

  /** Linear fade progress, 0 (hidden) to 1 (fully shown). */
  function shownOf(trip: Trip, time: number): number {
    const fadeIn =
      motion.still || motion.fadeMs <= 0 ? 1 : Math.min(1, (time - trip.bornAt) / motion.fadeMs);
    const left = trip.endsAt - time;
    const fadeOut = trip.fadeOutMs > 0 ? Math.min(1, left / trip.fadeOutMs) : left > 0 ? 1 : 0;
    return Math.max(0, Math.min(fadeIn, fadeOut));
  }

  // The marker stops where the trip ends; a still trip never moves.
  const along = (trip: Trip, time: number) =>
    trip.start + trip.speed * Math.max(0, Math.min(time, trip.endsAt) - trip.bornAt);

  const live = () => slots.flatMap((slot) => (slot.trip ? [slot.trip] : []));

  function retire(ids: readonly number[], time: number, fadeMs = motion.fadeMs) {
    const gone = new Set(ids);
    for (const { trip } of slots) {
      if (!trip || !gone.has(trip.id)) continue;
      // Fade out from the current opacity, never brighten first.
      const shown = shownOf(trip, time);
      trip.fadeOutMs = fadeMs;
      trip.endsAt = Math.min(trip.endsAt, time + fadeMs * shown);
      changes++;
    }
  }

  /** When a slot freed at `time` spawns again. */
  function respawnAt(time: number): number {
    if (motion.still) return time;
    if (time < burst.until) return time + between(random, [0, burst.ms / 2]);
    return time + between(random, config.respawnMs);
  }

  return {
    refill(time, ms) {
      if (motion.still || draining) return;
      burst = { until: time + ms, ms };
      for (const slot of slots) {
        if (!slot.trip) slot.spawnAt = Math.min(slot.spawnAt, time + between(random, [0, ms]));
      }
    },
    step(time, view) {
      for (const slot of slots) {
        if (slot.trip && time >= slot.trip.endsAt) {
          slot.trip = null;
          slot.spawnAt = respawnAt(time);
          changes++;
        }
        if (draining || view.paused || slot.trip || time < slot.spawnAt) continue;
        slot.trip = spawn(time, view);
        if (slot.trip) changes++;
        // Nothing clear to drive on: try again after the usual wait.
        else if (!motion.still) slot.spawnAt = respawnAt(time);
      }
    },
    count: () => live().length,
    version: () => changes,
    features(time, zoom, layerOpacity) {
      const frag = motion.fragmentPx / worldPx(zoom);
      return live().flatMap((trip): TripFeature[] => {
        const opacity = motion.ease(shownOf(trip, time)) * layerOpacity;
        if (opacity <= 0) return [];
        const d = along(trip, time);
        const here = at(trip.path, trip.cum, d).p;
        const ahead = at(trip.path, trip.cum, d + frag / 4).p;
        const behind = at(trip.path, trip.cum, d - frag / 4).p;
        const base = { tone: trip.tone, bearing: bearingOf(behind, ahead), opacity };
        return [
          line(slice(trip.path, trip.cum, d - frag, d), { ...base, kind: "behind" }),
          line(slice(trip.path, trip.cum, d, d + frag), { ...base, kind: "ahead" }),
          {
            type: "Feature",
            properties: { ...base, kind: "truck" },
            geometry: { type: "Point", coordinates: toLonLat(here) },
          },
        ];
      });
    },
    remaining(time, zoom) {
      const frag = motion.fragmentPx / worldPx(zoom);
      return live().map((trip) => {
        const d = along(trip, time);
        const end = Number.isFinite(trip.endsAt) ? along(trip, trip.endsAt) : d;
        return { id: trip.id, stretch: slice(trip.path, trip.cum, d - frag, end + frag) };
      });
    },
    retire,
    drain(time, fadeMs) {
      draining = true;
      retire(
        live().map((trip) => trip.id),
        time,
        fadeMs,
      );
    },
  };
}
