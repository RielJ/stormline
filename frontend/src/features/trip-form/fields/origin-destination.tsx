import { ArrowDownUp } from "lucide-react";

import { Button } from "@/shared/ui/button";
import { DestinationSuggestions } from "@/features/destination-suggestions/destination-suggestions";
import { useEditorStore } from "@/features/trip-editor/editor-store";
import { PlaceField } from "@/features/trip-editor/place-field";
import { editTrip, useTripStore } from "@/features/trip-form/trip-store";

/** Swaps the draft's two places with their typed text. No request, no plan. */
function swapPlaces(): void {
  const draft = useTripStore.getState().draft;
  if (!draft) return;
  editTrip({ origin: draft.destination, destination: draft.origin });
  useEditorStore.getState().swapSearch();
}

/**
 * Origin and Destination of the Trip editor's draft, with a swap button between them and
 * the freight-hub suggestions under Destination while it is empty.
 */
export function OriginDestination() {
  return (
    <div className="flex flex-col gap-2">
      <PlaceField field="origin" />
      <div className="-my-1 flex justify-end">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Swap origin and destination"
          title="Swap origin and destination"
          onClick={swapPlaces}
        >
          <ArrowDownUp />
        </Button>
      </div>
      <PlaceField field="destination" />
      <DestinationSuggestions
        onChoose={() => useEditorStore.getState().clearSearch("destination")}
      />
    </div>
  );
}
