import { useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { RotateCw, ServerCrash } from "lucide-react";

import { useHealthQuery } from "@/shared/api/health-query";
import { usePrefersReducedMotion } from "@/shared/lib/use-prefers-reduced-motion";
import { cn } from "@/shared/lib/utils";
import { Button } from "@/shared/ui/button";
import { factAt } from "@/features/planning-status/product-facts";
import {
  CARD_ENTER_SCALE,
  ENTER_WAITING,
  ENTER_WAITING_DEMO,
  FAILURE_MOTION,
  WAITING_CARD_MOTION,
  stepTransition,
  waitingStep,
} from "@/features/planning-status/waiting-sequences";
import { useRevealStore, type WaitingKind } from "@/features/reveal/reveal-store";
import { useDemoActive } from "@/features/demo-session/demo-session";

/** What the stage shows: the Waiting card, the failure card, or nothing. */
type StageContent = { kind: "waiting"; waking: boolean } | { kind: "failure" } | null;

/**
 * Where the Waiting card and the failure card sit, over the middle of the map (spec: Waiting
 * card, Failure). One card frame holds either, so the Waiting card morphs into the failure
 * card and back. While the server wakes with nothing planned yet, the page behind is washed
 * out and out of reach, as the waking-server card always was.
 *
 * `failure` is the failure card's content, or null when the last planning action did not fail.
 */
export function PlanningStatusStage({ failure }: { failure: ReactNode }) {
  const health = useHealthQuery();
  const waitingPhase = useRevealStore((s) => s.phase === "waiting");
  const kind = useRevealStore((s) => s.waitingKind);
  const reducedMotion = usePrefersReducedMotion();
  // A demo replays a recording and needs no server, so it never waits for one to wake.
  const demo = useDemoActive();
  const waking = !health.isSuccess && !demo;

  const content: StageContent =
    waitingPhase || waking ? { kind: "waiting", waking } : failure ? { kind: "failure" } : null;
  // Waking with nothing in flight covers the page; a planning wait keeps the map in view.
  const blocking = waking && !waitingPhase;

  return (
    <div
      className={cn(
        "absolute inset-0 grid place-items-center p-4",
        blocking
          ? "z-50 bg-slate-50/80 backdrop-blur-sm"
          : "pointer-events-none z-30 *:pointer-events-auto",
      )}
    >
      <AnimatePresence>
        {content ? (
          <motion.section
            key="planning-status"
            aria-label="Planning status"
            data-testid="planning-status"
            layout
            className="floating-card w-full max-w-[360px] overflow-hidden p-4"
            {...cardEntrance(kind, reducedMotion)}
            transition={{ layout: stepTransition(FAILURE_MOTION.height, reducedMotion) }}
          >
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.div
                key={content.kind}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={stepTransition(FAILURE_MOTION.content, reducedMotion)}
              >
                {content.kind === "waiting" ? <WaitingCard waking={content.waking} /> : failure}
              </motion.div>
            </AnimatePresence>
          </motion.section>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

/** The card's entrance (spec: Entering Waiting) and its exit as the reveal starts. */
function cardEntrance(kind: WaitingKind, reducedMotion: boolean) {
  const step = waitingStep(kind === "demo" ? ENTER_WAITING_DEMO : ENTER_WAITING, "card");
  return {
    initial: { opacity: 0, scale: reducedMotion ? 1 : CARD_ENTER_SCALE },
    animate: {
      opacity: 1,
      scale: 1,
      transition: stepTransition(step, reducedMotion),
    },
    exit: {
      opacity: 0,
      transition: stepTransition(WAITING_CARD_MOTION.exit, reducedMotion),
    },
  };
}

/**
 * The Waiting card's content (spec: Waiting card): one real status line, the elapsed time,
 * a rotating product fact and a thin indeterminate bar. No stage check marks, no progress.
 * The waking-server state is the same card with another status line; after 90 s without a
 * healthy server it offers **Try again**.
 */
export function WaitingCard({ waking }: { waking: boolean }) {
  const health = useHealthQuery();
  const startedAt = useRevealStore((s) => s.waitStartedAt);
  const waitingPhase = useRevealStore((s) => s.phase === "waiting");

  if (waking && health.isError) {
    return (
      <div role="alert" className="flex flex-col items-center gap-3 text-center">
        <ServerCrash aria-hidden className="size-7 text-muted-foreground" />
        <h2 className="font-semibold">The server did not wake up</h2>
        <p className="text-sm text-muted-foreground">
          It did not answer for 90 seconds. It may still be starting.
        </p>
        <Button onClick={() => void health.refetch()}>
          <RotateCw data-icon="inline-start" />
          Try again
        </Button>
      </div>
    );
  }

  return (
    <div role="status" data-testid="waiting-card" className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-semibold">
          {waking ? "Waking the server…" : "Preparing your Trip plan…"}
        </h2>
        {/* Restarts with each wait; the waking state counts from when the card showed. */}
        <Elapsed key={waitingPhase ? startedAt : "waking"} />
      </div>
      {waking ? (
        <p className="-mt-1.5 text-sm text-muted-foreground">
          The free host sleeps when idle. The first load can take up to a minute.
        </p>
      ) : null}
      <Fact />
      <IndeterminateBar />
    </div>
  );
}

/** Whole seconds since the card showed, ticking once per second in tabular numerals. */
function Elapsed() {
  const [startedAt] = useState(() => performance.now());
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const id = setInterval(
      () => setSeconds(Math.floor((performance.now() - startedAt) / 1000)),
      WAITING_CARD_MOTION.tickMs,
    );
    return () => clearInterval(id);
  }, [startedAt]);
  return (
    <span aria-hidden className="text-sm font-medium text-muted-foreground tabular-nums">
      {seconds} s
    </span>
  );
}

/** A short product fact, a new one every 4 s: the old fades out, the new rises and fades in. */
function Fact() {
  const reducedMotion = usePrefersReducedMotion();
  const [startedAt] = useState(() => performance.now());
  const { everyMs, risePx, step } = WAITING_CARD_MOTION.fact;
  const [fact, setFact] = useState(() => factAt({ elapsedMs: 0, everyMs }));
  useEffect(() => {
    const id = setInterval(
      () => setFact(factAt({ elapsedMs: performance.now() - startedAt, everyMs })),
      everyMs,
    );
    return () => clearInterval(id);
  }, [startedAt, everyMs]);
  const transition = stepTransition(step, reducedMotion);

  return (
    // Not announced: a new fact every 4 s would talk over the status line.
    <div
      aria-live="off"
      className="relative min-h-[2.75rem] text-sm text-pretty text-muted-foreground"
    >
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.p
          key={fact}
          data-testid="product-fact"
          initial={{ opacity: 0, y: risePx }}
          animate={{ opacity: 1, y: 0, transition }}
          exit={{ opacity: 0, transition }}
        >
          {fact}
        </motion.p>
      </AnimatePresence>
    </div>
  );
}

/** A thin bar that slides on a loop with linear easing: busy, without claiming progress. */
function IndeterminateBar() {
  const reducedMotion = usePrefersReducedMotion();
  return (
    <div aria-hidden className="relative h-0.5 overflow-hidden rounded-full bg-muted">
      <motion.span
        className="absolute inset-y-0 left-0 w-1/3 rounded-full bg-primary"
        initial={{ x: "-100%" }}
        animate={reducedMotion ? { x: "100%" } : { x: ["-100%", "300%"] }}
        transition={
          reducedMotion
            ? { duration: 0 }
            : { duration: WAITING_CARD_MOTION.barMs / 1000, ease: "linear", repeat: Infinity }
        }
      />
    </div>
  );
}
