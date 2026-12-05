import { MapIcon, MessageSquareText } from "lucide-react";

import { Button } from "@/shared/ui/button";
import { CommandBar } from "@/features/trip-editor/command-bar";
import { primaryActionOf, useEditorStore } from "@/features/trip-editor/editor-store";
import { planFromTripEditor } from "@/features/trip-editor/open-trip-editor";
import { useCancelTripEditor } from "@/features/trip-editor/use-cancel-trip-editor";
import { ProposalCard } from "@/features/trip-editor/proposal-card";
import { isPlannable, showsProposal } from "@/features/trip-editor/proposal";
import { useDepartureInRange } from "@/features/trip-form/use-departure-check";
import { useEditedTrip, useTripStore, type TripInputs } from "@/features/trip-form/trip-store";

/** "Plan this Trip", or "Re-plan Trip" for a submitted Trip opened with Edit Trip. */
function describeActionOf(action: ReturnType<typeof primaryActionOf>) {
  return action === "Re-plan Trip" ? action : "Plan this Trip";
}

/**
 * Describe mode: the command bar, then the proposal it gives (or the draft, e.g. the
 * submitted Trip after Edit Trip), then **Prompt again**, **Edit on Map**, **Cancel** and
 * **Plan this Trip**. Nothing here changes the committed Trip until that last press.
 * Proposal updates are read out by a polite live region; focus never moves for them.
 */
export function DescribeMode() {
  const cancel = useCancelTripEditor();
  const draft = useEditedTrip((t): TripInputs => t);
  const interpretation = useEditorStore((s) => s.interpretation);
  const prefill = useEditorStore((s) => s.prefill);
  const announcement = useEditorStore((s) => s.announcement);
  const hasSubmission = useTripStore((s) => s.submitted !== null);
  const proposal = showsProposal({ draft, interpretation, prefill });
  const inRange = useDepartureInRange(draft);
  const plannable = isPlannable({ draft, interpretation }) && inRange;
  const primary = describeActionOf(primaryActionOf({ prefill, hasSubmission }));

  return (
    <div className="flex min-h-0 flex-col">
      <div className="flex min-h-0 flex-col gap-4 overflow-y-auto overscroll-contain px-4 pt-1 pb-4">
        <CommandBar />
        {proposal ? <ProposalCard /> : null}
      </div>
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
      <div className="flex flex-wrap items-center gap-2 border-t bg-muted/40 px-4 py-3">
        {proposal ? (
          <div className="mr-auto flex gap-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-muted-foreground"
              onClick={() => useEditorStore.getState().focusPrompt()}
            >
              <MessageSquareText data-icon="inline-start" />
              Prompt again
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-muted-foreground"
              onClick={() => useEditorStore.getState().setMode("map")}
            >
              <MapIcon data-icon="inline-start" />
              Edit on Map
            </Button>
          </div>
        ) : (
          <span className="mr-auto" />
        )}
        <div className="flex gap-2 max-md:w-full max-md:*:flex-1">
          <Button type="button" variant="outline" onClick={cancel}>
            Cancel
          </Button>
          <Button
            type="button"
            data-primary-action=""
            disabled={!plannable}
            onClick={() => {
              const { draft: current } = useTripStore.getState();
              const { interpretation: latest } = useEditorStore.getState();
              if (current && isPlannable({ draft: current, interpretation: latest })) {
                planFromTripEditor();
              }
            }}
          >
            {primary}
          </Button>
        </div>
      </div>
    </div>
  );
}
