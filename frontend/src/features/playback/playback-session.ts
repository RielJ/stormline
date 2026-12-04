// `node --test` imports this file (playback-session.test.ts): import values only from
// packages or relative siblings with the `.ts` extension; `@/` only for types.
import type { PlanResponse, PlanRoute } from "@/shared/api/types";
import type { MapCamera } from "@/shared/map/map-camera";
import { clampHour, MAX_SLIDER_HOUR } from "./playback-hour.ts";
import type { PlaybackMode, PlaybackStore } from "./playback-store.ts";
import { tripHours, truckAt } from "./truck-at.ts";

/** Simulated hours per second: Drive, Drive while parked, Play all. */
const SPEED = { one: 2.2, onePark: 9, all: 3 };
const DRIVE_ZOOM = 6.9;
const DRIVE_PITCH = 50;
const INTRO_MS = { one: 2600, all: 900 };
/** Playback starts after this even if the intro move never reports its end. */
const INTRO_FALLBACK_MS = { one: 3400, all: 1400 };
/** How long a finished playback stays on its last frame before the camera returns. */
const LINGER_MS = 1400;
const OUTRO_MS = { level: 500, fit: 1200 };

/** A playback in progress, from Drive or Play all until it ends. */
type Session = {
  mode: PlaybackMode;
  route: PlanRoute | null;
  /** The last Slider hour it plays to. */
  end: number;
};

export type SessionView = {
  mode: PlaybackMode;
  /** Intro, or the hour advancing by itself. */
  running: boolean;
  /** Stopped on the last hour; the button replays. */
  done: boolean;
};

/** Time as the session sees it: the frame loop and its timers. */
export type PlaybackClock = {
  /** Milliseconds on the clock that frames are stamped with. */
  now: () => number;
  /** Run `frame` on the next frame with that frame's time; returns its id. */
  nextFrame: (frame: (time: number) => void) => number;
  cancelFrame: (id: number) => void;
  /** Run `fire` once after `ms`; returns its id. */
  after: (ms: number, fire: () => void) => number;
  /** Cancel an `after`; an unknown or missing id does nothing. */
  cancel: (id: number | undefined) => void;
};

/** A key press, as far as the session cares about it. */
export type KeyPress = { key: string; stopPropagation: () => void };

/** Key presses that reach the session before anything else on the page. */
export type KeySource = {
  /** Start listening; returns the call that stops. */
  listen: (onKey: (event: KeyPress) => void) => () => void;
};

/** What the session runs on, fixed for its lifetime: the playback store, time and keys. */
export type SessionPorts = {
  store: PlaybackStore;
  clock: PlaybackClock;
  keys: KeySource;
};

/** What the engine needs from React: the camera, reduced motion and the Trip plan. */
export type SessionDeps = {
  camera: MapCamera;
  reduced: boolean;
  plan: PlanResponse;
};

export type PlaybackSession = {
  /** Drive or Play all pressed: start it, or pause / resume / replay its own session. */
  press: (mode: PlaybackMode, route: PlanRoute) => void;
  /** Exit or Esc: end the session; during the return to the overview, finish it at once. */
  exit: () => void;
  /** Take the latest camera, reduced-motion setting and Trip plan. */
  configure: (deps: SessionDeps) => void;
  /** Listen to the slider and Esc; returns the cleanup that also stops every timer. */
  attach: () => () => void;
};

/**
 * Drive and Play all. A session runs a camera intro, advances the Slider hour by itself,
 * and on the end (or Exit/Esc) returns the camera to the overview. Pause keeps the session,
 * so resuming does not replay the intro. Moving the slider pauses it. The shared `phase`
 * goes intro → playing → outro → idle; paused is `playing` with no frame loop running.
 */
export function createPlaybackSession(
  { store, clock, keys }: SessionPorts,
  initial: SessionDeps,
  onView: (view: SessionView | null) => void,
): PlaybackSession {
  let deps = initial;
  let session: Session | null = null;
  let running = false;
  let raf = 0;
  let last = 0;
  let lingerT: number | undefined;
  let introT: number | undefined;
  /** The hour this engine last set; any other change comes from the slider. */
  let ownHour: number | null = null;

  /** A camera move that settles after `ms` even if MapLibre never reports its end. */
  function settle(move: Promise<void>, ms: number): Promise<void> {
    return Promise.race([move, new Promise<void>((resolve) => clock.after(ms, resolve))]);
  }

  function sync() {
    const s = session;
    if (!s) return onView(null);
    const { phase, hour } = store.getState();
    onView({
      mode: s.mode,
      running: phase === "intro" || running,
      done: phase === "playing" && !running && hour >= s.end,
    });
  }

  function applyHour(hour: number) {
    ownHour = clampHour(hour);
    store.getState().setHour(hour);
  }

  /** The follow camera: centre the driven truck at every hour while a Drive plays. */
  function follow(hour: number) {
    if (!session?.route || deps.reduced) return;
    if (store.getState().phase !== "playing") return;
    void deps.camera.jumpTo({ center: truckAt(session.route, hour).lngLat });
  }

  function pause() {
    clock.cancelFrame(raf);
    if (!running) return;
    running = false;
    sync();
  }

  function clearTimers() {
    clock.cancel(lingerT);
    clock.cancel(introT);
  }

  function endSession({ restore = true }: { restore?: boolean } = {}) {
    const s = session;
    if (!s) return;
    session = null;
    pause();
    clearTimers();
    sync();
    if (!restore) return;
    store.getState().setPhase("outro");
    const cam = deps.camera;
    const still = deps.reduced;
    const back = async () => {
      // A new session started meanwhile owns the camera and the phase.
      if (session) return;
      if (cam.overview) {
        const fit = cam.fitBounds(cam.overview, {
          padding: cam.pads().idle,
          pitch: 0,
          bearing: 0,
          duration: still ? 0 : OUTRO_MS.fit,
        });
        await settle(fit, OUTRO_MS.fit + 300);
      }
      if (!session && store.getState().phase === "outro") store.getState().stop();
    };
    // jumpTo stops any running flight (MapLibre's jumpTo calls stop() first) and, with
    // no target, leaves the camera where it is.
    void cam.jumpTo({});
    if (s.mode === "one" && !still) {
      const level = cam.easeTo({
        pitch: 0,
        bearing: 0,
        padding: cam.pads().zero,
        duration: OUTRO_MS.level,
      });
      void settle(level, OUTRO_MS.level + 300).then(back);
    } else {
      void back();
    }
  }

  function speedAt(hour: number) {
    if (session?.mode !== "one" || !session.route) return SPEED.all;
    const kind = truckAt(session.route, hour).kind;
    return kind === "break" || kind === "off_duty" ? SPEED.onePark : SPEED.one;
  }

  function loop(t: number) {
    const s = session;
    if (!s) return;
    const dt = Math.min(0.1, (t - last) / 1000);
    last = t;
    const hour = store.getState().hour;
    const next = Math.min(s.end, hour + dt * speedAt(hour));
    applyHour(next);
    follow(next);
    if (next >= s.end) {
      pause();
      lingerT = clock.after(LINGER_MS, () => {
        if (session === s && !running) endSession();
      });
      return;
    }
    raf = clock.nextFrame(loop);
  }

  function resume() {
    if (!session || running) return;
    if (store.getState().hour >= session.end) applyHour(0);
    clock.cancel(lingerT);
    store.getState().setPhase("playing");
    running = true;
    last = clock.now();
    raf = clock.nextFrame(loop);
    sync();
  }

  function startSession(mode: PlaybackMode, route: PlanRoute) {
    const end =
      mode === "one"
        ? Math.min(MAX_SLIDER_HOUR, tripHours(route))
        : Math.min(MAX_SLIDER_HOUR, Math.max(...deps.plan.routes.map(tripHours)));
    const s: Session = { mode, route: mode === "one" ? route : null, end };
    session = s;
    store.getState().start(mode, mode === "one" ? route.id : null);
    applyHour(0);
    sync();

    const go = () => {
      clock.cancel(introT);
      if (session === s && store.getState().phase === "intro") resume();
    };
    const cam = deps.camera;
    const still = deps.reduced;
    let intro: Promise<void> = Promise.resolve();
    if (mode === "one" && !still) {
      intro = cam.flyTo({
        center: truckAt(route, 0).lngLat,
        zoom: DRIVE_ZOOM,
        pitch: DRIVE_PITCH,
        bearing: 0,
        padding: cam.pads().follow,
        duration: INTRO_MS.one,
      });
    } else if (cam.overview) {
      // Play all, and Drive with reduced motion: the camera stays at the overview.
      // MapLibre adds the map's own padding (the follow pad after a Drive) to the fit's, and
      // skips a fit that no longer fits; clear it first.
      void cam.jumpTo({ padding: cam.pads().zero });
      intro = cam.fitBounds(cam.overview, {
        padding: cam.pads().cine,
        pitch: 0,
        bearing: 0,
        duration: still ? 0 : INTRO_MS.all,
      });
    }
    void intro.then(go);
    introT = clock.after(INTRO_FALLBACK_MS[mode], go);
  }

  /** The slider moved the hour: pause, keep the session, cut the intro short. */
  function onStore(state: { phase: string; hour: number }, prev: { phase: string; hour: number }) {
    const s = session;
    if (!s) return;
    if (state.phase === "idle" && prev.phase !== "idle") {
      // Reset from outside (a new Trip plan): drop the session.
      session = null;
      pause();
      clearTimers();
      return sync();
    }
    if (state.hour === prev.hour || state.hour === ownHour) return;
    pause();
    clock.cancel(lingerT);
    if (state.phase === "intro") {
      clock.cancel(introT);
      void deps.camera.jumpTo({});
      store.getState().setPhase("playing");
    }
    if (state.hour > s.end) applyHour(s.end);
    follow(store.getState().hour);
    sync();
  }

  /** Esc ends a session, before anything else on the page reacts to it. */
  function onKey(event: KeyPress) {
    if (event.key !== "Escape" || !session) return;
    event.stopPropagation();
    endSession();
  }

  return {
    press(mode, route) {
      const s = session;
      if (s && s.mode === mode) {
        const { phase, hour } = store.getState();
        if (phase === "intro") return;
        if (!running && hour >= s.end) {
          applyHour(0);
          return resume();
        }
        return running ? pause() : resume();
      }
      if (s) endSession({ restore: false });
      startSession(mode, route);
    },
    exit() {
      if (session) return endSession();
      if (store.getState().phase === "outro") store.getState().stop();
    },
    configure(next) {
      deps = next;
    },
    attach() {
      const unsubscribe = store.subscribe(onStore);
      const unlisten = keys.listen(onKey);
      return () => {
        unsubscribe();
        unlisten();
        clock.cancelFrame(raf);
        running = false;
        clearTimers();
      };
    },
  };
}
