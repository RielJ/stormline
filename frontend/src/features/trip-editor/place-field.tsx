import { useEffect, useId, useRef, useState } from "react";
import { CircleAlert, LoaderCircle, MapPinIcon, RotateCwIcon, SearchIcon } from "lucide-react";

import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/shared/ui/input-group";
import { Button } from "@/shared/ui/button";
import { Label } from "@/shared/ui/label";
import { PlaceMenu, type PlaceOption } from "@/features/geocoding/place-picker";
import {
  usePlaceSuggestions,
  type PlaceSuggestions,
} from "@/features/geocoding/use-place-suggestions";
import { locate } from "@/features/map-pick/current-location";
import { startPicking } from "@/features/map-pick/pick-store";
import { MIN_SEARCH_LENGTH, useEditorStore } from "@/features/trip-editor/editor-store";
import type { PlaceField as Field } from "@/features/trip-form/edit-place";
import { useEditedTrip } from "@/features/trip-form/trip-store";
import { useSelectPlace } from "@/features/trip-form/use-select-place";

const LABEL: Record<Field, string> = { origin: "Origin", destination: "Destination" };

/** Use current location: idle, waiting for the browser, or why it failed. */
type LocateStatus = { kind: "idle" } | { kind: "locating" } | { kind: "failed"; message: string };

/**
 * The menu's rows in order: Choose on map, Use current location as this field, then the
 * places the last search found.
 */
function placeOptions(field: Field, menuId: string, result: PlaceSuggestions): PlaceOption[] {
  const found = result.kind === "ready" ? result.suggestions : [];
  const id = (index: number) => `${menuId}-option-${index}`;
  return [
    { kind: "choose-on-map", key: "choose-on-map", id: id(0) },
    {
      kind: "current-location",
      key: "current-location",
      id: id(1),
      label: `Use current location as ${field}`,
    },
    ...found.map((s, i): PlaceOption => ({
      kind: "place",
      key: `${s.label}@${s.lat},${s.lon}`,
      id: id(i + 2),
      place: { label: s.label, lat: s.lat, lon: s.lon },
      country: s.country,
    })),
  ];
}

/** Next row for an arrow key, wrapping; -1 (no row) steps to the first or the last. */
function stepIndex({ index, count, by }: { index: number; count: number; by: 1 | -1 }): number {
  if (index < 0) return by === 1 ? 0 : count - 1;
  return (index + by + count) % count;
}

/**
 * The Origin or Destination input of the Trip editor. Typing changes only the local text;
 * Enter or **Search places** sends one search. Focusing it opens its menu: **Choose on
 * map**, **Use current location**, then the searched places. Choosing a place fills the
 * draft and never plans; the map and the location go through a picking session first.
 */
export function PlaceField({ field }: { field: Field }) {
  const inputId = useId();
  const menuId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  // Focus the editor moved here (on open, after picking): it does not open the menu.
  const quietFocus = useRef(false);

  const place = useEditedTrip((t) => t[field]);
  const search = useEditorStore((s) => s.search[field]);
  const menuOpen = useEditorStore((s) => s.menuField === field);
  const focusField = useEditorStore((s) => s.focusField);
  const focusRequest = useEditorStore((s) => s.focusRequest);
  const result = usePlaceSuggestions(search.query);
  const options = placeOptions(field, menuId, result);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [locating, setLocating] = useState<LocateStatus>({ kind: "idle" });
  const note = useEditorStore((s) =>
    s.placeNote?.field === field && s.placeNote.lat === place?.lat && s.placeNote.lon === place?.lon
      ? s.placeNote.message
      : null,
  );
  const selectPlace = useSelectPlace();

  useEffect(() => {
    if (focusField !== field) return;
    quietFocus.current = true;
    inputRef.current?.focus({ preventScroll: true });
    quietFocus.current = false;
  }, [field, focusField, focusRequest]);

  const editor = () => useEditorStore.getState();
  const openMenu = () => {
    if (!menuOpen) setActiveIndex(-1);
    editor().setMenuField(field);
  };
  const closeMenu = () => {
    if (editor().menuField === field) editor().setMenuField(null);
    setActiveIndex(-1);
  };
  const submitSearch = () => {
    editor().submitSearch(field);
    setActiveIndex(-1);
    openMenu();
  };
  // One browser position per press (never watched); a fix starts a picking session there.
  const locateHere = async () => {
    setLocating({ kind: "locating" });
    const found = await locate(navigator.geolocation);
    if (found.kind !== "located") {
      setLocating({ kind: "failed", message: found.message });
      return;
    }
    setLocating({ kind: "idle" });
    startPicking(field, {
      pin: found.position,
      source: { kind: "location", accuracyM: found.accuracyM },
    });
  };
  const choose = (option: PlaceOption) => {
    closeMenu();
    switch (option.kind) {
      case "choose-on-map":
        setLocating({ kind: "idle" });
        startPicking(field);
        return;
      case "current-location":
        void locateHere();
        return;
      case "place":
        setLocating({ kind: "idle" });
        editor().clearSearch(field);
        selectPlace(field, option.place);
        return;
    }
  };

  const text = search.text ?? place?.label ?? "";
  const typed = (search.text ?? "").trim().length;
  const hint =
    search.text === null
      ? "Type a city or address, then press Enter."
      : typed < MIN_SEARCH_LENGTH
        ? `Type at least ${MIN_SEARCH_LENGTH} characters, then press Enter.`
        : "Press Enter to search places.";

  return (
    <div
      ref={wrapperRef}
      className="relative flex flex-col gap-2"
      onBlur={(e) => {
        // The menu stays open while focus moves inside the field (to Search places, Retry).
        if (!wrapperRef.current?.contains(e.relatedTarget)) closeMenu();
      }}
    >
      <Label htmlFor={inputId}>{LABEL[field]}</Label>
      <InputGroup>
        <InputGroupAddon>
          <MapPinIcon aria-hidden className={place ? "text-foreground/70" : undefined} />
        </InputGroupAddon>
        <InputGroupInput
          ref={inputRef}
          id={inputId}
          data-trip-field={field}
          role="combobox"
          autoComplete="off"
          aria-autocomplete="list"
          aria-expanded={menuOpen}
          aria-controls={menuOpen ? menuId : undefined}
          aria-activedescendant={
            menuOpen && activeIndex >= 0 ? options[activeIndex]?.id : undefined
          }
          placeholder="Search a city or address"
          value={text}
          onFocus={() => {
            if (!quietFocus.current) openMenu();
          }}
          onClick={openMenu}
          onChange={(e) => {
            editor().setSearchText(field, e.target.value);
            setActiveIndex(-1);
            openMenu();
          }}
          onKeyDown={(e) => {
            switch (e.key) {
              case "ArrowDown":
              case "ArrowUp": {
                e.preventDefault();
                if (!menuOpen) {
                  openMenu();
                  return;
                }
                const by = e.key === "ArrowDown" ? 1 : -1;
                setActiveIndex((index) => stepIndex({ index, count: options.length, by }));
                return;
              }
              case "Enter": {
                // Never the form's implicit submit: Enter searches or chooses, it never plans.
                e.preventDefault();
                const active = menuOpen ? options[activeIndex] : undefined;
                if (active) choose(active);
                else submitSearch();
                return;
              }
              case "Escape":
                // The editor's Escape (Cancel) yields while this menu is open.
                if (menuOpen) closeMenu();
                return;
            }
          }}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            size="icon-xs"
            aria-label="Search places"
            title="Search places"
            onClick={() => {
              submitSearch();
              inputRef.current?.focus({ preventScroll: true });
            }}
          >
            <SearchIcon />
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      <LocateMessage status={locating} onRetry={() => void locateHere()} />
      {note ? (
        <p data-testid={`place-note-${field}`} className="text-xs text-muted-foreground">
          {note}
        </p>
      ) : null}
      {menuOpen ? (
        <div
          data-slot="place-menu"
          className="absolute inset-x-0 top-full z-20 mt-1 overflow-hidden rounded-lg bg-popover text-popover-foreground shadow-md ring-1 ring-foreground/10"
        >
          <PlaceMenu
            id={menuId}
            label={`${LABEL[field]} places`}
            options={options}
            result={result}
            activeIndex={activeIndex}
            onChoose={choose}
            hint={hint}
          />
        </div>
      ) : null}
    </div>
  );
}

/** Use current location's progress, or why it failed with **Try again**. */
function LocateMessage({ status, onRetry }: { status: LocateStatus; onRetry: () => void }) {
  switch (status.kind) {
    case "idle":
      return null;
    case "locating":
      return (
        <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <LoaderCircle aria-hidden className="size-3.5 animate-spin motion-reduce:animate-none" />
          Finding your location…
        </p>
      );
    case "failed":
      return (
        <div role="alert" className="flex items-center gap-2 text-xs">
          <CircleAlert aria-hidden className="size-3.5 flex-none text-destructive" />
          <span className="mr-auto">{status.message}</span>
          <Button type="button" variant="outline" size="xs" onClick={onRetry}>
            <RotateCwIcon data-icon="inline-start" />
            Try again
          </Button>
        </div>
      );
  }
}
