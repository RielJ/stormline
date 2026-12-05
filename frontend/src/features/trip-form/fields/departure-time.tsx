import { useId, useState } from "react";

import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { useOriginTimeZone } from "@/features/geocoding/use-origin-time-zone";
import {
  checkDeparture,
  departureWindow,
  zoneAbbreviation,
} from "@/features/trip-form/departure-window";
import { editTrip, useEditedTrip } from "@/features/trip-form/trip-store";
import { useNow } from "@/features/trip-form/use-now";

/**
 * Departure time in the origin's time zone (resolved from its coordinates), limited to 30 days
 * back (a replay of past weather) through 7 days ahead. A valid value is committed to the Trip on blur or Enter, so typing
 * each part of the date does not plan the Trip again.
 */
export function DepartureTime() {
  const id = useId();
  const origin = useEditedTrip((t) => t.origin);
  const departureLocal = useEditedTrip((t) => t.departureLocal);
  const timeZone = useOriginTimeZone(origin);
  const now = useNow();
  // A draft while the person edits; null shows the Trip's value.
  const [draft, setDraft] = useState<string | null>(null);

  const value = draft ?? departureLocal ?? "";
  const range = timeZone ? departureWindow({ now, timeZone }) : null;
  const check = range && value ? checkDeparture(value, range) : null;
  const invalid = check !== null && check.kind !== "ok";

  // An out-of-window draft stays in the field with its error and is not planned.
  const commit = () => {
    if (draft === null || draft === "" || invalid) return;
    if (draft !== departureLocal) editTrip({ departureLocal: draft });
    setDraft(null);
  };

  const hint = !origin
    ? "Times are in the origin's local time zone."
    : timeZone
      ? `Local time at the origin: ${zoneAbbreviation({ now, timeZone })} (${timeZone}).`
      : "Finding the origin's time zone…";

  return (
    <div className="flex flex-col gap-2" data-invalid={invalid || undefined}>
      <Label htmlFor={id}>Departure time</Label>
      {range ? (
        <Input
          id={id}
          type="datetime-local"
          value={value}
          min={range.earliest}
          max={range.latest}
          aria-invalid={invalid || undefined}
          aria-describedby={`${id}-hint`}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
            }
          }}
        />
      ) : (
        // Until the origin's time zone is known, a text field says why instead of the native
        // "mm/dd/yyyy, --:-- --" mask. React keeps this element for the datetime field once
        // the zone resolves, so it is controlled (empty) from the first render.
        <Input
          id={id}
          type="text"
          value=""
          disabled
          placeholder={origin ? "Finding the origin's time zone…" : "Set once you pick an origin"}
          aria-describedby={`${id}-hint`}
        />
      )}
      <p id={`${id}-hint`} className="text-xs text-muted-foreground">
        {hint}
      </p>
      {invalid ? (
        <p role="alert" className="text-xs text-destructive">
          {check.message}
        </p>
      ) : null}
    </div>
  );
}
