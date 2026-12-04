import { useState, type ReactNode } from "react";
import { ChevronsUpDownIcon, CrosshairIcon, MapPinIcon, RotateCwIcon } from "lucide-react";

import { Button } from "@/shared/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/shared/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";
import type { Place, Suggestion } from "@/shared/api/types";
import {
  MIN_QUERY_LENGTH,
  usePlaceSuggestions,
  type PlaceSuggestions,
} from "@/features/geocoding/use-place-suggestions";

type PlacePickerProps = {
  id: string;
  /** Which Trip field this picks; other features find the trigger by it (`editPlace`). */
  field: "origin" | "destination";
  value: Place | null;
  placeholder: string;
  onSelect: (place: Place) => void;
  /** "Choose on map": the next map click sets this field instead. */
  onChooseOnMap: () => void;
};

/** A place search (US and Canada) in a popover: type 3+ characters, pick a suggestion. */
export function PlacePicker({
  id,
  field,
  value,
  placeholder,
  onSelect,
  onChooseOnMap,
}: PlacePickerProps) {
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          data-trip-field={field}
          variant="outline"
          type="button"
          role="combobox"
          aria-expanded={open}
          className="w-full justify-between font-normal"
        >
          <span className="flex min-w-0 items-center gap-2">
            <MapPinIcon
              aria-hidden
              className={value ? "text-foreground/70" : "text-muted-foreground/70"}
            />
            {value ? (
              <span className="truncate">{value.label}</span>
            ) : (
              <span className="truncate text-muted-foreground">{placeholder}</span>
            )}
          </span>
          <ChevronsUpDownIcon data-icon="inline-end" className="opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) p-0" align="start">
        {/* Mounted only while open, so each search starts empty and nothing runs when closed. */}
        <PlaceSearch
          onSelect={(place) => {
            onSelect(place);
            setOpen(false);
          }}
          onChooseOnMap={() => {
            setOpen(false);
            onChooseOnMap();
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

function PlaceSearch({
  onSelect,
  onChooseOnMap,
}: {
  onSelect: (place: Place) => void;
  onChooseOnMap: () => void;
}) {
  const [query, setQuery] = useState("");
  const result = usePlaceSuggestions(query);

  return (
    // The server already matched and ranked the places; cmdk must not filter them again.
    <Command shouldFilter={false}>
      <CommandInput
        value={query}
        onValueChange={setQuery}
        placeholder="City or address in the US or Canada"
      />
      <CommandList>
        <CommandGroup>
          <CommandItem value="choose-on-map" onSelect={onChooseOnMap}>
            <CrosshairIcon aria-hidden className="text-primary" />
            Choose on map
          </CommandItem>
        </CommandGroup>
        <CommandSeparator />
        <SearchResults result={result} onSelect={onSelect} />
      </CommandList>
    </Command>
  );
}

function SearchResults({
  result,
  onSelect,
}: {
  result: PlaceSuggestions;
  onSelect: (place: Place) => void;
}) {
  switch (result.kind) {
    case "too-short":
      return <Hint>Type at least {MIN_QUERY_LENGTH} characters.</Hint>;
    case "loading":
      return <Hint>Searching…</Hint>;
    case "unavailable":
      return (
        <div role="alert" className="flex flex-col items-center gap-2 py-4 text-sm">
          <span>{result.message}</span>
          <Button type="button" variant="outline" size="sm" onClick={result.retry}>
            <RotateCwIcon data-icon="inline-start" />
            Retry
          </Button>
        </div>
      );
    case "ready":
      if (result.suggestions.length === 0) {
        return (
          <CommandEmpty>
            No places found in the US or Canada. Trips must start and end in the US or Canada.
          </CommandEmpty>
        );
      }
      return (
        <CommandGroup>
          {result.suggestions.map((s) => (
            <CommandItem
              key={suggestionKey(s)}
              value={suggestionKey(s)}
              onSelect={() => onSelect({ label: s.label, lat: s.lat, lon: s.lon })}
            >
              <span className="truncate">{s.label}</span>
              <span className="ml-auto text-xs text-muted-foreground">{s.country}</span>
            </CommandItem>
          ))}
        </CommandGroup>
      );
  }
}

function suggestionKey(s: Suggestion): string {
  return `${s.label}@${s.lat},${s.lon}`;
}

function Hint({ children }: { children: ReactNode }) {
  return <p className="py-6 text-center text-sm text-muted-foreground">{children}</p>;
}
