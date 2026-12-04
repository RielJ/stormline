import { useState } from "react";
import { ChevronRight, MapPin, RotateCw, TriangleAlert } from "lucide-react";

import { Button } from "@/shared/ui/button";
import { editPlace } from "@/features/trip-form/edit-place";
import { describePlanError, type PlanErrorAction } from "@/features/trip-form/plan-error";

type PlanErrorCardProps = {
  error: Error;
  onRetry: () => void;
  /** A retry is in flight: its button spins and is disabled. */
  retrying: boolean;
};

/**
 * A failed Trip plan: what happened in plain words, the action that fixes it, and the
 * provider's own text behind "Details". It takes the top of the Recommendation card, in view
 * without scrolling the form; the form stays editable.
 */
export function PlanErrorCard({ error, onRetry, retrying }: PlanErrorCardProps) {
  const view = describePlanError(error);
  const [showDetail, setShowDetail] = useState(false);

  return (
    <div
      role="alert"
      data-testid="plan-error"
      className="flex flex-col gap-3 rounded-lg border border-destructive/25 bg-destructive/[0.04] p-3"
    >
      <div className="flex gap-2.5">
        <TriangleAlert aria-hidden className="mt-0.5 size-4 flex-none text-destructive" />
        <div className="flex min-w-0 flex-col gap-1">
          <p className="font-semibold text-foreground">{view.title}</p>
          <p className="text-sm text-pretty text-muted-foreground">{view.body}</p>
        </div>
      </div>
      {view.actions.length > 0 ? (
        <div className="flex flex-wrap gap-2 pl-6.5">
          {view.actions.map((action) => (
            <ActionButton key={action} action={action} onRetry={onRetry} retrying={retrying} />
          ))}
        </div>
      ) : null}
      {view.detail ? (
        <div className="pl-6.5">
          <button
            type="button"
            aria-expanded={showDetail}
            onClick={() => setShowDetail((v) => !v)}
            className="group inline-flex items-center gap-1 rounded text-xs text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <ChevronRight
              aria-hidden
              className="size-3 transition-transform duration-150 group-aria-expanded:rotate-90 motion-reduce:transition-none"
            />
            Details
          </button>
          {showDetail ? (
            <p className="mt-1.5 rounded-md bg-muted px-2 py-1.5 font-mono text-[11px] break-words text-muted-foreground">
              {view.detail}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function ActionButton({
  action,
  onRetry,
  retrying,
}: {
  action: PlanErrorAction;
  onRetry: () => void;
  retrying: boolean;
}) {
  switch (action) {
    case "retry":
      return (
        <Button type="button" size="sm" variant="outline" disabled={retrying} onClick={onRetry}>
          <RotateCw
            data-icon="inline-start"
            className={retrying ? "animate-spin motion-reduce:animate-none" : undefined}
          />
          Try again
        </Button>
      );
    case "origin":
    case "destination":
      return (
        <Button type="button" size="sm" variant="outline" onClick={() => editPlace(action)}>
          <MapPin data-icon="inline-start" />
          Change {action}
        </Button>
      );
  }
}
