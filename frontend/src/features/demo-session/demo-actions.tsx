import { useQueryClient } from "@tanstack/react-query";
import { LayoutList, Send } from "lucide-react";

import { Button } from "@/shared/ui/button";
import { returnToLanding } from "@/features/landing/canvas-transition";
import { openTripEditor } from "@/features/trip-editor/open-trip-editor";
import { endDemo, useDemoActive } from "@/features/demo-session/demo-session";

/**
 * **Plan your own Trip**: ends the demo session, clears its Trip plan and opens a fresh
 * editor in Describe.
 */
export function PlanYourOwnTripButton() {
  const queryClient = useQueryClient();
  return (
    <Button
      type="button"
      size="sm"
      className="min-w-0"
      onClick={() => {
        endDemo({ queryClient });
        openTripEditor({ prefill: "empty" });
      }}
    >
      <Send data-icon="inline-start" />
      Plan your own Trip
    </Button>
  );
}

/**
 * **Choose another demo**: ends the demo session and goes back to the landing with the
 * four-preset Demo Trips chooser open.
 */
export function ChooseAnotherDemoButton() {
  const queryClient = useQueryClient();
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="min-w-0"
      onClick={() => returnToLanding({ queryClient, chooser: true })}
    >
      <LayoutList data-icon="inline-start" />
      Choose another demo
    </Button>
  );
}

/** A demo session's two exits, side by side on one row; nothing outside a demo. */
export function DemoActions() {
  const demo = useDemoActive();
  if (!demo) return null;
  return (
    <div className="grid grid-cols-2 gap-2">
      <PlanYourOwnTripButton />
      <ChooseAnotherDemoButton />
    </div>
  );
}
