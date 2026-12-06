import { ArrowRight, Route, Sparkles } from "lucide-react";
import { motion } from "motion/react";
import { useId, useState, type ReactNode } from "react";

import { useIsPhone } from "@/shared/layout/use-is-phone";
import { usePrefersReducedMotion } from "@/shared/lib/use-prefers-reduced-motion";
import { cn } from "@/shared/lib/utils";
import { Button } from "@/shared/ui/button";
import { DISCLOSURE } from "@/features/trip-editor/command-bar";
import { MAX_PROMPT_LENGTH } from "@/features/trip-editor/editor-store";
import { planATrip } from "@/features/landing/canvas-transition";
import { DemoTripsButton } from "@/features/landing/demo-chooser";
import {
  HERO_ENTER,
  heroAway,
  heroCardEnter,
  heroCardExitOf,
  heroExitOf,
  heroRest,
  motionTransition,
  stepOf,
  type HeroExit,
  type HeroPart as HeroPartName,
} from "@/features/landing/landing-sequences";

/**
 * One of the hero's four parts. It enters on its step of `HERO_ENTER` and leaves by the
 * exit `AnimatePresence` passes down as `custom`. It takes clicks from its first frame.
 */
function HeroPart({
  part,
  children,
  className,
}: {
  part: HeroPartName;
  children: ReactNode;
  className?: string;
}) {
  const reduced = usePrefersReducedMotion();
  return (
    <motion.div
      className={className}
      initial={heroAway(reduced)}
      animate={{
        ...heroRest(reduced),
        transition: motionTransition(stepOf(HERO_ENTER, part), reduced),
      }}
      variants={{ exit: (exit: HeroExit) => heroExitOf({ part, exit, reduced }) }}
      exit="exit"
    >
      {children}
    </motion.div>
  );
}

/**
 * The hero's Describe input: Plan opens the editor with this text in its command bar and
 * interprets it there. Empty, Plan opens the editor on its empty command bar.
 */
function DescribeStart() {
  const id = useId();
  const disclosureId = useId();
  const [text, setText] = useState("");
  return (
    <form
      aria-label="Describe your Trip"
      className="grid gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        planATrip({ kind: "describe", text });
      }}
    >
      <label htmlFor={id} className="sr-only">
        Describe your Trip
      </label>
      <div className="flex h-14 items-center gap-2 rounded-2xl border border-input bg-background pr-2 pl-4 shadow-sm transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
        <Sparkles aria-hidden className="size-4 flex-none text-primary" />
        <input
          id={id}
          value={text}
          maxLength={MAX_PROMPT_LENGTH}
          autoComplete="off"
          enterKeyHint="go"
          placeholder="Woodridge, IL to Denver tomorrow 6 AM, 42,000 lb"
          aria-describedby={disclosureId}
          className="h-full min-w-0 flex-1 bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground md:text-[15px]"
          onChange={(e) => setText(e.target.value)}
        />
        <Button type="submit" className="h-10 px-4 text-sm">
          Plan
          <ArrowRight data-icon="inline-end" />
        </Button>
      </div>
      <p id={disclosureId} className="px-1 text-[11px] leading-snug text-muted-foreground">
        {DISCLOSURE}
      </p>
    </form>
  );
}

/** Quiet text actions under the input: the form route and the Demo Trips chooser. */
const SECONDARY_ACTION =
  "h-auto px-0 text-sm text-foreground has-data-[icon=inline-end]:pr-0 has-data-[icon=inline-start]:pl-0";

/**
 * The landing's only block (hero E, prompt-first glass card): the Stormline mark, the
 * headline, the explanation, a Describe input with Plan, then "Fill in the form instead"
 * and Demo Trips, on a frosted card at the lower left over the map. On a phone it spans
 * the width at the bottom. Render it inside `AnimatePresence` with the exit as `custom`.
 */
export function Hero() {
  const phone = useIsPhone();
  const reduced = usePrefersReducedMotion();
  return (
    <motion.section
      aria-labelledby="landing-headline"
      data-testid="landing-hero"
      // Weather pockets keep off the hero card (ambient-trucks).
      data-ambient-avoid
      initial={{ opacity: 0 }}
      animate={heroCardEnter(reduced)}
      variants={{ exit: (exit: HeroExit) => heroCardExitOf({ exit, reduced }) }}
      exit="exit"
      className={cn(
        "absolute z-20 grid rounded-3xl bg-background/30 shadow-[0_20px_50px_-20px_rgb(15_23_42/0.35)] ring-1 ring-white/60 backdrop-blur-xl backdrop-saturate-150 dark:ring-white/10",
        phone
          ? // Above the zoom buttons and the map credit at the bottom right.
            "inset-x-3 bottom-[calc(5.25rem+env(safe-area-inset-bottom))] gap-3 p-5"
          : "bottom-10 left-10 w-[min(560px,46vw)] gap-4 p-7",
      )}
    >
      <HeroPart
        part="mark"
        className="flex items-center gap-2 text-[15px] font-semibold tracking-tight text-foreground"
      >
        <Route aria-hidden className="size-[18px]" />
        Stormline
      </HeroPart>
      <HeroPart part="headline">
        <h2
          id="landing-headline"
          className={cn(
            "font-bold tracking-[-0.035em] text-balance text-foreground",
            phone ? "text-[28px] leading-[1.08]" : "text-[clamp(30px,2.9vw,40px)] leading-[1.05]",
          )}
        >
          Route trucks around the weather they’ll actually meet.
        </h2>
      </HeroPart>
      <HeroPart part="explanation">
        <p className="text-[15px] leading-normal text-pretty text-muted-foreground">
          Each Checkpoint is forecast for the hour the truck reaches it. Up to three Routes, ranked
          by Severe miles first.
        </p>
      </HeroPart>
      <HeroPart part="actions" className="grid gap-3">
        <DescribeStart />
        <div className="flex items-center gap-4">
          <Button
            variant="link"
            className={SECONDARY_ACTION}
            onClick={() => planATrip({ kind: "form" })}
          >
            Fill in the form instead
          </Button>
          <span aria-hidden className="h-4 w-px bg-foreground/15" />
          <DemoTripsButton variant="link" className={SECONDARY_ACTION} />
        </div>
      </HeroPart>
    </motion.section>
  );
}
