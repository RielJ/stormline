import type { LonLat, PlanResponse, PlanRoute } from "@/shared/api/types";
import type { CameraView as CameraState, MapCamera } from "@/shared/map/map-camera";
import type { Sequence } from "@/shared/motion/sequence";
import { cameraMotion, stepOf } from "@/features/routes/route-map-motion";
import { clampHour, MAX_SLIDER_HOUR } from "./playback-hour.ts";
import {
  DRIVE_START,
  EXIT,
  PLAY_ALL_START,
  SETTLE_SLACK_MS,
  VIEW_SWITCH,
} from "./playback-motion.ts";
import { playbackRate } from "./playback-speed.ts";
import type { CameraView, PlaybackMode, PlaybackState, PlaybackStore } from "./playback-store.ts";
import { headingAt, tripHours, truckAt } from "./truck-at.ts";

/** Chase: close in and pitched behind the Truck (v6's drive camera). */
const DRIVE_ZOOM = 6.9;
const DRIVE_PITCH = 50;
/** Route view: wider, north-up, flat. */
const ROUTE_VIEW_ZOOM = 5.8;
/** Chase faces the road this far ahead, so small bends do not swing the map. */
const CHASE_LOOKAHEAD_MI = 25;
/** How quickly Chase turns towards the road's heading: seconds to cover most of a turn. */
const CHASE_TURN_S = 0.6;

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
  /** Listen to the store and Esc; returns the cleanup that also stops every timer. */
  attach: () => () => void;
};

/** Where Drive's follow camera points: everything but the padding. */
type Pose = { center: LonLat; zoom: number; pitch: number; bearing: number };

/** A camera move from `from` into the follow pose, played by the frame loop. */
type Blend = { from: Pose; start: number; duration: number; easing: (t: number) => number };

/** `b` minus `a` in degrees, the short way round: -180..180. */
function turn(a: number, b: number): number {
  return ((((b - a) % 360) + 540) % 360) - 180;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function mixPose(a: Pose, b: Pose, t: number): Pose {
  return {
    center: [lerp(a.center[0], b.center[0], t), lerp(a.center[1], b.center[1], t)],
    zoom: lerp(a.zoom, b.zoom, t),
    pitch: lerp(a.pitch, b.pitch, t),
    bearing: a.bearing + turn(a.bearing, b.bearing) * t,
  };
}

function poseOf(view: CameraState): Pose {
  return { center: view.center, zoom: view.zoom, pitch: view.pitch, bearing: view.bearing };
}

/**
 * Drive Route and Play all. A session runs a camera intro, advances the Slider hour by itself
 * at the chosen speed (fast-forwarding through Hours of Service rests), and stops on its last
 * hour with Replay. Exit (or Esc) returns the camera to the view from before playback. Pause
 * keeps the session, so resuming does not replay the intro. Moving the slider pauses it. The
 * shared `phase` goes intro → playing → outro → idle; paused is `playing` with no frame loop.
 * Drive's camera follows the Truck in Chase or Route view; switching views eases between them.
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
  let introT: number | undefined;
  /** The hour this engine last set; any other change comes from the slider. */
  let ownHour: number | null = null;
  /** The camera from before playback started: Exit returns to it. */
  let home: CameraState | null = null;
  /** Chase's bearing, turning smoothly towards the road's heading. */
  let chaseBearing = 0;
  let blend: Blend | null = null;

  function motion(sequence: Sequence) {
    return cameraMotion(stepOf(sequence, "camera"), deps.reduced);
  }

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

  /** The road's heading ahead of the Truck at `hour`. */
  function roadHeading(route: PlanRoute, hour: number): number {
    return headingAt(route, truckAt(route, hour).mile, CHASE_LOOKAHEAD_MI);
  }

  /** The follow pose for Drive at `hour` in `view`. */
  function poseAt(route: PlanRoute, hour: number, view: CameraView): Pose {
    const center = truckAt(route, hour).lngLat;
    return view === "chase"
      ? { center, zoom: DRIVE_ZOOM, pitch: DRIVE_PITCH, bearing: chaseBearing }
      : { center, zoom: ROUTE_VIEW_ZOOM, pitch: 0, bearing: 0 };
  }

  /** Ease the follow camera into its pose from wherever the camera is now. */
  function blendIn(sequence: Sequence) {
    const view = deps.camera.view();
    const { duration, easing } = motion(sequence);
    blend =
      view && duration > 0 ? { from: poseOf(view), start: clock.now(), duration, easing } : null;
  }

  /** The follow camera: put the driven Truck in the camera view at `hour`. */
  function follow(hour: number) {
    const route = session?.route;
    if (!route || store.getState().phase !== "playing") return;
    let pose = poseAt(route, hour, store.getState().cameraView);
    if (blend) {
      const t = (clock.now() - blend.start) / blend.duration;
      // A bezier ease may stop just short of 1: past the end, take the pose itself.
      if (t >= 1) blend = null;
      else pose = mixPose(blend.from, pose, blend.easing(t));
    }
    void deps.camera.jumpTo({ ...pose, padding: deps.camera.pads().follow });
  }

  /** Paused: move the camera into the view at the current hour as one move. */
  function easeToView(sequence: Sequence) {
    const route = session?.route;
    if (!route) return;
    blend = null;
    const pose = poseAt(route, store.getState().hour, store.getState().cameraView);
    void deps.camera.easeTo({ ...pose, padding: deps.camera.pads().follow, ...motion(sequence) });
  }

  function pause() {
    clock.cancelFrame(raf);
    if (!running) return;
    running = false;
    sync();
  }

  function stopAll() {
    pause();
    clock.cancel(introT);
    blend = null;
  }

  function endSession({ restore = true }: { restore?: boolean } = {}) {
    if (!session) return;
    session = null;
    stopAll();
    sync();
    if (!restore) return;
    store.getState().setPhase("outro");
    const cam = deps.camera;
    const back = home;
    const { duration, easing } = motion(EXIT);
    // jumpTo stops any running flight (MapLibre's jumpTo calls stop() first) and, with no
    // target, leaves the camera where it is.
    void cam.jumpTo({});
    const move = back
      ? cam.easeTo({ ...poseOf(back), padding: back.padding, duration, easing })
      : cam.overview
        ? cam.fitBounds(cam.overview, {
            padding: cam.pads().idle,
            pitch: 0,
            bearing: 0,
            duration,
            easing,
          })
        : Promise.resolve();
    void settle(move, duration + SETTLE_SLACK_MS).then(() => {
      // A new session started meanwhile owns the camera and the phase.
      if (!session && store.getState().phase === "outro") finish();
    });
  }

  /** Back to idle: the camera is home. */
  function finish() {
    home = null;
    store.getState().stop();
  }

  function rateAt(s: Session, hour: number): number {
    const trucks = s.route
      ? [truckAt(s.route, hour).kind]
      : deps.plan.routes.map((route) => truckAt(route, hour).kind);
    return playbackRate({ mode: s.mode, trucks, speed: store.getState().speed });
  }

  function loop(t: number) {
    const s = session;
    if (!s) return;
    const dt = Math.min(0.1, (t - last) / 1000);
    last = t;
    const hour = store.getState().hour;
    const next = Math.min(s.end, hour + dt * rateAt(s, hour));
    applyHour(next);
    if (s.route) {
      const heading = roadHeading(s.route, next);
      chaseBearing += turn(chaseBearing, heading) * (1 - Math.exp(-dt / CHASE_TURN_S));
    }
    follow(next);
    if (next >= s.end) return pause();
    raf = clock.nextFrame(loop);
  }

  function resume() {
    const s = session;
    if (!s || running) return;
    if (store.getState().hour >= s.end) applyHour(0);
    store.getState().setPhase("playing");
    if (s.route) {
      chaseBearing = roadHeading(s.route, store.getState().hour);
      blendIn(VIEW_SWITCH);
    }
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
    // Exit returns to the view from before the first playback, even after a switch of mode.
    if (store.getState().phase === "idle") home = deps.camera.view();
    session = s;
    store.getState().start(mode, mode === "one" ? route.id : null);
    applyHour(0);
    sync();

    const go = () => {
      clock.cancel(introT);
      if (session === s && store.getState().phase === "intro") resume();
    };
    const cam = deps.camera;
    let intro: Promise<void> = Promise.resolve();
    let ms = 0;
    if (mode === "one") {
      chaseBearing = roadHeading(route, 0);
      const pose = poseAt(route, 0, store.getState().cameraView);
      const { duration, easing } = motion(DRIVE_START);
      ms = duration;
      const target = { ...pose, padding: cam.pads().follow };
      intro = duration > 0 ? cam.flyTo({ ...target, duration, easing }) : cam.jumpTo(target);
    } else if (cam.overview) {
      // MapLibre adds the map's own padding (the follow pad after a Drive) to the fit's, and
      // skips a fit that no longer fits; clear it first.
      void cam.jumpTo({ padding: cam.pads().zero });
      const { duration, easing } = motion(PLAY_ALL_START);
      ms = duration;
      intro = cam.fitBounds(cam.overview, {
        padding: cam.pads().cine,
        pitch: 0,
        bearing: 0,
        duration,
        easing,
      });
    }
    void intro.then(go);
    introT = clock.after(ms + SETTLE_SLACK_MS, go);
  }

  /** The camera view changed: ease into it (inside the frame loop while playing). */
  function onCameraView() {
    if (session?.mode !== "one" || store.getState().phase !== "playing") return;
    if (running) blendIn(VIEW_SWITCH);
    else easeToView(VIEW_SWITCH);
  }

  /** The slider moved the hour: pause, keep the session, cut the intro short. */
  function onStore(state: PlaybackState, prev: PlaybackState) {
    const s = session;
    if (!s) return;
    if (state.phase === "idle" && prev.phase !== "idle") {
      // Reset from outside (a new Trip plan): drop the session.
      session = null;
      home = null;
      stopAll();
      return sync();
    }
    if (state.cameraView !== prev.cameraView) onCameraView();
    if (state.hour === prev.hour || state.hour === ownHour) return;
    pause();
    if (state.phase === "intro") {
      clock.cancel(introT);
      void deps.camera.jumpTo({});
      store.getState().setPhase("playing");
    }
    if (state.hour > s.end) applyHour(s.end);
    blend = null;
    if (s.route) chaseBearing = roadHeading(s.route, store.getState().hour);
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
      if (store.getState().phase === "outro") finish();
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
        stopAll();
      };
    },
  };
}

/** For tests: the follow camera's fixed values. */
export const FOLLOW = { DRIVE_ZOOM, DRIVE_PITCH, ROUTE_VIEW_ZOOM } as const;
