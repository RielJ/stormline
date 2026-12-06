import { useId } from "react";

import type { PlaceCandidate, PlaceMatch } from "@/shared/api/types";
import { cn } from "@/shared/lib/utils";
import {
  candidatesToChoose,
  selectedCandidate,
  type PlaceRole,
} from "@/features/trip-editor/proposal";
import { chooseProposalCandidate } from "@/features/trip-editor/use-interpret";
import { useEditedTrip } from "@/features/trip-form/trip-store";

const COUNTRY = { US: "United States", CA: "Canada" } as const satisfies Record<
  PlaceCandidate["country"],
  string
>;

const LEGEND = { origin: "Which origin?", destination: "Which destination?" } as const;

/**
 * The places that match an ambiguous origin or destination, each with its region (in the
 * label) and country, as a radio group. A choice fills the draft and never plans; nothing
 * is chosen until the user picks one. `min-w-0` overrides a fieldset's min-content width, so
 * long labels truncate instead of widening the column.
 */
export function PlaceCandidates({ role, match }: { role: PlaceRole; match: PlaceMatch }) {
  const name = useId();
  const place = useEditedTrip((t) => t[role]);
  if (!candidatesToChoose(match, place)) return null;
  const selected = selectedCandidate(match, place);

  return (
    <fieldset className="flex min-w-0 flex-col gap-1.5 rounded-lg border bg-muted/30 p-2.5">
      <legend className="px-1 text-xs font-medium">{LEGEND[role]}</legend>
      {match.candidates.map((candidate, index) => (
        <label
          key={`${candidate.label}@${candidate.lat},${candidate.lon}`}
          className={cn(
            "flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
            index === selected && "bg-background shadow-xs",
          )}
        >
          <input
            type="radio"
            name={name}
            checked={index === selected}
            onChange={() => chooseProposalCandidate({ role, index })}
            className="accent-primary"
          />
          <span className="min-w-0 flex-1 truncate">{candidate.label}</span>
          <span className="text-xs text-muted-foreground">{COUNTRY[candidate.country]}</span>
        </label>
      ))}
    </fieldset>
  );
}
