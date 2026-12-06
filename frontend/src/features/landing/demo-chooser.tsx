import { ChevronDown, Play } from "lucide-react";
import { useRef, type KeyboardEvent, type RefObject } from "react";

import { useIsPhone } from "@/shared/layout/use-is-phone";
import { usePrefersReducedMotion } from "@/shared/lib/use-prefers-reduced-motion";
import { cn } from "@/shared/lib/utils";
import { useUnits } from "@/shared/units/units-store";
import { Button } from "@/shared/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";
import {
  DEMO_PRESETS,
  type DemoPreset,
  type DemoPresetId,
} from "@/features/trip-form/demo-presets";
import { useTripStore } from "@/features/trip-form/trip-store";
import { demoReplay } from "@/features/demo-replay/demo-replay";
import {
  closeDemoChooser,
  enterPlanner,
  openDemoChooser,
  useLandingStore,
} from "@/features/landing/landing-store";
import { rovingIndex } from "@/features/landing/chooser-keys";
import { sheetAnimationStyle } from "@/features/landing/landing-sequences";

/** Marks each Run demo button, the stops of the chooser's arrow-key navigation. */
const RUN_ATTR = "data-demo-run";

/** The chooser's Run demo buttons, in order. */
function runButtons(list: HTMLElement | null): HTMLElement[] {
  return list ? [...list.querySelectorAll<HTMLElement>(`[${RUN_ATTR}]`)] : [];
}

/**
 * Run demo: the chooser closes, the landing leaves for the planner and the preset's
 * recorded Trip replays, with its recorded departure (`runDemo`). No API call.
 */
function runDemo(preset: DemoPreset & { id: DemoPresetId }): void {
  enterPlanner({ exit: "demo" });
  useTripStore.getState().runDemo({ id: preset.id, request: demoReplay(preset.id).request });
}

/**
 * The four Demo presets: origin → destination, the suggested Load weight in the global
 * units and a Run demo button each. It promises no weather. Up and Down (Home, End) move
 * between the presets.
 */
function PresetList({ listRef }: { listRef: RefObject<HTMLUListElement | null> }) {
  const units = useUnits();
  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    const buttons = runButtons(listRef.current);
    const current = buttons.findIndex((b) => b === document.activeElement);
    const next = rovingIndex({ key: e.key, current, count: buttons.length });
    if (next === null) return;
    e.preventDefault();
    buttons[next]?.focus();
  };
  return (
    <ul
      ref={listRef}
      aria-label="Demo presets"
      onKeyDown={onKeyDown}
      className="flex flex-col overflow-hidden rounded-lg border bg-background"
    >
      {DEMO_PRESETS.map((preset) => {
        const labelId = `demo-preset-${preset.id}`;
        return (
          <li
            key={preset.id}
            data-testid="demo-preset"
            className="flex items-center gap-3 py-2.5 pr-2.5 pl-3 not-first:border-t"
          >
            <span className="grid min-w-0 flex-1 gap-0.5">
              <span id={labelId} className="text-sm leading-tight font-medium text-pretty">
                {preset.origin.label} → {preset.destination.label}
              </span>
              <span className="text-xs leading-tight text-muted-foreground tabular-nums">
                Load weight {units.weight(preset.loadLb)}
              </span>
            </span>
            <Button
              size="sm"
              variant="secondary"
              {...{ [RUN_ATTR]: "" }}
              aria-describedby={labelId}
              onClick={() => runDemo(preset)}
            >
              <Play data-icon="inline-start" />
              Run demo
            </Button>
          </li>
        );
      })}
    </ul>
  );
}

/** Focus the first preset's Run demo button (the chooser's open focus). */
function focusFirst(list: HTMLElement | null, e: Event): void {
  const first = runButtons(list)[0];
  if (!first) return;
  e.preventDefault();
  first.focus();
}

/**
 * Closing without Run demo puts focus back on the Demo Trips button, also when the chooser
 * was opened from elsewhere (`openDemoChooser`).
 */
function restoreFocus(trigger: HTMLElement | null, e: Event): void {
  e.preventDefault();
  // Run demo left for the planner: the hero is on its way out.
  if (useLandingStore.getState().entered) return;
  if (trigger?.isConnected) trigger.focus({ preventScroll: true });
}

const COPY = {
  title: "Demo Trips",
  description: "Each demo plans a real Trip, like one you enter.",
} as const;

/**
 * The secondary **Demo Trips** action and its chooser: an anchored popover on desktop, a
 * bottom sheet on a phone. Opening it makes no request.
 */
export function DemoTripsButton({
  className,
  variant = "outline",
}: {
  className?: string;
  /** "link": a quiet text action, as in the hero's secondary row. */
  variant?: "outline" | "link";
}) {
  const phone = useIsPhone();
  const reduced = usePrefersReducedMotion();
  const open = useLandingStore((s) => s.chooserOpen);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const onOpenChange = (next: boolean) => (next ? openDemoChooser() : closeDemoChooser());

  const trigger = (
    <Button
      ref={triggerRef}
      size="lg"
      variant={variant}
      aria-haspopup="dialog"
      aria-expanded={open}
      className={cn("h-11 px-4 text-base", className)}
      onClick={phone ? () => openDemoChooser() : undefined}
    >
      Demo Trips
      <ChevronDown data-icon="inline-end" />
    </Button>
  );

  if (phone) {
    return (
      <>
        {trigger}
        <Dialog open={open} onOpenChange={onOpenChange}>
          <DialogContent
            data-demo-chooser=""
            // Modal: the editor's `/` shortcut stays out while the sheet is open.
            aria-modal="true"
            className="top-auto bottom-0 max-w-full translate-y-0 gap-3 rounded-b-none pb-[calc(1rem+env(safe-area-inset-bottom))] sm:max-w-full motion-safe:data-open:slide-in-from-bottom motion-safe:data-closed:slide-out-to-bottom"
            // The sheet rises instead of the dialog's zoom, on this feature's own timing.
            style={sheetAnimationStyle({ open, reduced })}
            onOpenAutoFocus={(e) => focusFirst(listRef.current, e)}
            onCloseAutoFocus={(e) => restoreFocus(triggerRef.current, e)}
          >
            <DialogHeader>
              <DialogTitle>{COPY.title}</DialogTitle>
              <DialogDescription>{COPY.description}</DialogDescription>
            </DialogHeader>
            <PresetList listRef={listRef} />
          </DialogContent>
        </Dialog>
      </>
    );
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        data-demo-chooser=""
        side="top"
        align="start"
        sideOffset={8}
        aria-label={COPY.title}
        className="w-[min(380px,calc(100vw-2rem))] gap-2"
        onOpenAutoFocus={(e) => focusFirst(listRef.current, e)}
        onCloseAutoFocus={(e) => restoreFocus(triggerRef.current, e)}
      >
        <div className="flex flex-col gap-0.5 px-0.5">
          <p className="font-medium">{COPY.title}</p>
          <p className="text-xs text-muted-foreground">{COPY.description}</p>
        </div>
        <PresetList listRef={listRef} />
      </PopoverContent>
    </Popover>
  );
}
