import { useQueryClient } from "@tanstack/react-query";
import { Route } from "lucide-react";
import { AlertDialog } from "radix-ui";
import { useState } from "react";

import { Button } from "@/shared/ui/button";
import { usePickStore } from "@/features/map-pick/pick-store";
import { usePlaybackStore } from "@/features/playback/playback-store";
import { usePlanStatus } from "@/features/trip-form/plan-status";
import { useRevealStore } from "@/features/reveal/reveal-store";
import { hasUnsavedEdits, returnToLanding } from "@/features/landing/canvas-transition";
import { useLandingStore, usePlannerControls } from "@/features/landing/landing-store";

/**
 * The Stormline mark is shown in the Editing, Planned and Failed states (and on an empty
 * planner). It is hidden while a plan request is in flight, while the Waiting card shows and
 * the Trip plan reveals (until the reveal is done), during playback, during map picking, and
 * while a canvas sequence plays.
 */
function useMarkShown(): boolean {
  const controls = usePlannerControls();
  const idle = useLandingStore((s) => s.transition === null);
  const planning = usePlanStatus() === "planning";
  const presenting = useRevealStore((s) => s.phase === "waiting" || s.phase === "revealing");
  const playback = usePlaybackStore((s) => s.phase !== "idle");
  const picking = usePickStore((s) => s.field !== null);
  return controls && idle && !planning && !presenting && !playback && !picking;
}

/**
 * The Stormline mark at the planner's top left (spec: Returning to the landing). It returns
 * to the landing, asking first when the editor draft has unsaved edits. It is rendered
 * outside the page's `main`, so it stays usable while the editor makes the page inert.
 */
export function StormlineMark() {
  const shown = useMarkShown();
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  if (!shown) return null;

  const leave = () => {
    setConfirming(false);
    returnToLanding({ queryClient });
  };

  return (
    <>
      <button
        type="button"
        aria-label="Stormline, return to landing"
        data-testid="stormline-mark"
        className="floating-card fixed top-4 left-4 z-40 flex h-10 animate-in items-center gap-2 px-3.5 text-[15px] font-semibold tracking-tight text-foreground transition-[background-color,scale] duration-250 ease-(--ease-out) fade-in-0 hover:bg-muted active:scale-[0.97] motion-reduce:active:scale-100"
        onClick={() => (hasUnsavedEdits() ? setConfirming(true) : leave())}
      >
        <Route aria-hidden className="size-[18px]" />
        Stormline
      </button>
      <LeaveDialog open={confirming} onStay={() => setConfirming(false)} onLeave={leave} />
    </>
  );
}

/** Confirms leaving an editor draft with unsaved edits: **Leave** or **Stay**. */
function LeaveDialog({
  open,
  onStay,
  onLeave,
}: {
  open: boolean;
  onStay: () => void;
  onLeave: () => void;
}) {
  return (
    <AlertDialog.Root open={open} onOpenChange={(next) => (next ? null : onStay())}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-50 bg-black/10 duration-100 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <AlertDialog.Content className="fixed top-1/2 left-1/2 z-50 grid w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-3 rounded-xl bg-popover p-4 text-sm text-popover-foreground shadow-xl ring-1 ring-foreground/10 duration-150 ease-(--ease-out) outline-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 sm:max-w-sm">
          <AlertDialog.Title className="text-base font-semibold">
            Leave this Trip?
          </AlertDialog.Title>
          <AlertDialog.Description className="text-muted-foreground">
            Your edits in the Trip editor have not been planned and will be lost.
          </AlertDialog.Description>
          <div className="flex justify-end gap-2 pt-1">
            <AlertDialog.Cancel asChild>
              <Button type="button" variant="outline">
                Stay
              </Button>
            </AlertDialog.Cancel>
            <AlertDialog.Action asChild>
              <Button type="button" onClick={onLeave}>
                Leave
              </Button>
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
