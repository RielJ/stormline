import type { ReactNode } from "react";
import { CrosshairIcon, LocateFixedIcon, RotateCwIcon } from "lucide-react";
import { cn } from "cn";

import { Button } from "@/shared/ui/button";
import type { Place } from "@/shared/api/types";
import type { PlaceSuggestions } from "@/features/geocoding/use-place-suggestions";

/** One row of a place menu: the actions first, then the searched places. `id` is the row's
 * element id, for the field's `aria-activedescendant`. */
export type PlaceOption = { id: string; key: string } & (
  | { kind: "choose-on-map" }
  /** `label` names the field it sets, e.g. "Use current location as origin". */
  | { kind: "current-location"; label: string }
  | { kind: "place"; place: Place; country: string }
);

type PlaceMenuProps = {
  id: string;
  /** Names the list, e.g. "Origin places". */
  label: string;
  options: PlaceOption[];
  result: PlaceSuggestions;
  /** The row the arrow keys point at, or -1 for none. */
  activeIndex: number;
  onChoose: (option: PlaceOption) => void;
  /** The search hint shown before a search: what Enter would do with the typed text. */
  hint: string;
};

/**
 * A place field's menu (US and Canada): **Choose on map**, **Use current location**, then
 * the results of the text the user explicitly searched. Focus stays in the field that opened it, which points at a
 * row with `aria-activedescendant`.
 */
export function PlaceMenu({
  id,
  label,
  options,
  result,
  activeIndex,
  onChoose,
  hint,
}: PlaceMenuProps) {
  return (
    <div className="flex flex-col">
      <ul id={id} role="listbox" aria-label={label} className="flex flex-col gap-0.5 p-1">
        {options.map((option, index) => (
          <li
            key={option.key}
            id={option.id}
            role="option"
            aria-selected={index === activeIndex}
            className={cn(
              "flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-sm select-none hover:bg-muted aria-selected:bg-muted",
              // A gap between the actions and the places.
              option.kind !== "place" && options[index + 1]?.kind === "place" && "mb-1",
            )}
            // Keep focus in the field: the row is chosen, the field stays the focus.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onChoose(option)}
          >
            {option.kind === "choose-on-map" ? (
              <>
                <CrosshairIcon aria-hidden className="size-4 text-primary" />
                Choose on map
              </>
            ) : option.kind === "current-location" ? (
              <>
                <LocateFixedIcon aria-hidden className="size-4 text-primary" />
                {option.label}
              </>
            ) : (
              <>
                <span className="truncate">{option.place.label}</span>
                <span className="ml-auto text-xs text-muted-foreground">{option.country}</span>
              </>
            )}
          </li>
        ))}
      </ul>
      <div className="border-t">
        <SearchStatus result={result} hint={hint} />
      </div>
    </div>
  );
}

function SearchStatus({ result, hint }: { result: PlaceSuggestions; hint: string }) {
  switch (result.kind) {
    case "idle":
      return <Hint>{hint}</Hint>;
    case "loading":
      return <Hint>Searching…</Hint>;
    case "unavailable":
      return (
        <div role="alert" className="flex flex-col items-center gap-2 py-3 text-sm">
          <span>{result.message}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onMouseDown={(e) => e.preventDefault()}
            onClick={result.retry}
          >
            <RotateCwIcon data-icon="inline-start" />
            Retry
          </Button>
        </div>
      );
    case "ready":
      return result.suggestions.length === 0 ? (
        <Hint>
          No places found in the US or Canada. Trips must start and end in the US or Canada.
        </Hint>
      ) : null;
  }
}

function Hint({ children }: { children: ReactNode }) {
  return <p className="px-3 py-3 text-center text-xs text-muted-foreground">{children}</p>;
}
