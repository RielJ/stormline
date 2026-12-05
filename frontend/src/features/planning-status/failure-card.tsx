import { useState } from "react";
import { ChevronRight, History, MapPin, PencilLine, RotateCw, TriangleAlert } from "lucide-react";

import { Button } from "@/shared/ui/button";
import { useDemoActive } from "@/features/demo-session/demo-session";
import { openTripEditor } from "@/features/trip-editor/open-trip-editor";
import { editPlace } from "@/features/trip-form/edit-place";
import { describePlanError } from "@/features/trip-form/plan-error";
import { useTripStore } from "@/features/trip-form/trip-store";

type FailureCardProps = {
  error: Error;
  /** Repeats the failed request; the Waiting card returns while it runs. */
  onRetry: () => void;
};

/**
 * A failed Trip plan (spec: Failure and degraded results): the failure in plain words, the
 * place actions that can fix it, **Retry**, **Edit Trip**, and **Return to previous plan**
 * when a recoverable previous Trip plan exists. A demo session is read-only (the editor never
 * opens in one), so a failed demo offers only Retry and the recovery. It takes the Waiting card's place and never
 * sits over an old plan. The provider's own text stays behind "Details".
 *
 * It renders the card's content only: the planning-status stage around it (`waiting-card.tsx`)
 * is the card, so the Waiting card morphs into this one.
 */
export function FailureCard({ error, onRetry }: FailureCardProps) {
  const view = describePlanError(error);
  const [showDetail, setShowDetail] = useState(false);
  const recoverable = useTripStore((s) => s.previous !== null);
  const demo = useDemoActive();
  const places = demo ? [] : view.actions.filter((action) => action !== "retry");

  return (
    <div role="alert" data-testid="plan-error" className="flex flex-col gap-3">
      <div className="flex gap-2.5">
        <TriangleAlert
          aria-hidden
          className="mt-0.5 size-4 flex-none text-destructive transition-colors duration-150"
        />
        <div className="flex min-w-0 flex-col gap-1">
          <p className="font-semibold text-foreground">{view.title}</p>
          <p className="text-sm text-pretty text-muted-foreground">{view.body}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 pl-6.5">
        <Button type="button" size="sm" onClick={onRetry}>
          <RotateCw data-icon="inline-start" />
          Retry
        </Button>
        {demo ? null : (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => openTripEditor({ prefill: "submitted" })}
          >
            <PencilLine data-icon="inline-start" />
            Edit Trip
          </Button>
        )}
        {places.map((field) => (
          <Button
            key={field}
            type="button"
            size="sm"
            variant="outline"
            onClick={() => editPlace(field)}
          >
            <MapPin data-icon="inline-start" />
            Change {field}
          </Button>
        ))}
        {recoverable ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => useTripStore.getState().recoverPrevious()}
          >
            <History data-icon="inline-start" />
            Return to previous plan
          </Button>
        ) : null}
      </div>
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
