import { Route, Send } from "lucide-react";
import { motion } from "motion/react";
import type { ReactNode } from "react";

import { useIsPhone } from "@/shared/layout/use-is-phone";
import { usePrefersReducedMotion } from "@/shared/lib/use-prefers-reduced-motion";
import { cn } from "@/shared/lib/utils";
import { Button } from "@/shared/ui/button";
import { planATrip } from "@/features/landing/canvas-transition";
import { DemoTripsButton } from "@/features/landing/demo-chooser";
import {
  HERO_ENTER,
  heroAway,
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
 * The landing's only block (Landing → app, variation 1): the Stormline mark, the headline,
 * the explanation and the two actions, at the lower left over the map. On a phone it spans
 * the width and the actions stack, Plan a Trip first. Render it inside `AnimatePresence`
 * with the exit as `custom`.
 */
export function Hero() {
  const phone = useIsPhone();
  return (
    <section
      aria-labelledby="landing-headline"
      data-testid="landing-hero"
      // Weather pockets keep off the hero text (ambient-trucks).
      data-ambient-avoid
      className={cn(
        "pointer-events-none absolute z-20 grid gap-[18px]",
        phone
          ? "inset-x-4 bottom-[calc(2.5rem+env(safe-area-inset-bottom))]"
          : "bottom-14 left-14 w-[min(520px,42vw)]",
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
          className="text-[clamp(34px,3.4vw,48px)] leading-[1.04] font-bold tracking-[-0.035em] text-balance text-foreground"
        >
          Route trucks around the weather they’ll actually meet.
        </h2>
      </HeroPart>
      <HeroPart part="explanation">
        <p className="max-w-[46ch] text-[17px] leading-[1.55] text-pretty text-muted-foreground">
          Each Checkpoint is forecast for the hour the truck reaches it. Up to three Routes, ranked
          by Severe miles first.
        </p>
      </HeroPart>
      <HeroPart
        part="actions"
        className={cn("pointer-events-auto flex gap-3", phone ? "flex-col" : "flex-row flex-wrap")}
      >
        <Button size="lg" className="h-11 px-5 text-base" onClick={planATrip}>
          <Send data-icon="inline-start" />
          Plan a Trip
        </Button>
        <DemoTripsButton />
      </HeroPart>
    </section>
  );
}
