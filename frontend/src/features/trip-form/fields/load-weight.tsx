import { useId, useState } from "react";

import { cn } from "@/shared/lib/utils";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/shared/ui/input-group";
import { Label } from "@/shared/ui/label";
import { useUnits } from "@/shared/units/units-store";
import { editTrip, useEditedTrip } from "@/features/trip-form/trip-store";

type WeightUnit = "lb" | "kg";

const KG_PER_LB = 0.45359237;
const MAX_LB = 45_000;
/** Pounds per unit: the store always holds lb. */
const LB_PER_UNIT = { lb: 1, kg: 1 / KG_PER_LB } as const satisfies Record<WeightUnit, number>;

/** A typical full load, rounded in each unit (42,000 lb is about 19,000 kg). */
const EXAMPLE = { lb: "e.g. 42,000", kg: "e.g. 19,000" } as const satisfies Record<
  WeightUnit,
  string
>;

const numberFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

function toUnit({ lb, unit }: { lb: number; unit: WeightUnit }): number {
  return Math.round(lb / LB_PER_UNIT[unit]);
}

/** The largest whole number the user may type in a unit (45,000 lb = 20,412 kg). */
function maxIn(unit: WeightUnit): number {
  return toUnit({ lb: MAX_LB, unit });
}

/**
 * Whole pounds for typed text, or null when it is not a number in 0–45,000 lb. Commas
 * and spaces are ignored. The rounded kg maximum (20,412) maps to exactly 45,000 lb.
 */
function parseLb({ text, unit }: { text: string; unit: WeightUnit }): number | null {
  const cleaned = text.replace(/[,\s]/g, "");
  if (cleaned === "") return null;
  const value = Number(cleaned);
  if (!Number.isFinite(value) || value < 0 || value > maxIn(unit)) return null;
  return Math.min(MAX_LB, Math.round(value * LB_PER_UNIT[unit]));
}

/**
 * Load weight in the Unit system's weight unit (lb or kg), stored in lb. A value is committed on blur or Enter; an
 * impossible weight (negative, above 45,000 lb, not a number) is refused and the last
 * good value stays in the Trip.
 */
export function LoadWeight() {
  const loadLb = useEditedTrip((t) => t.loadLb);
  const unit: WeightUnit = useUnits().weightUnit;
  // Text being typed; null shows the stored weight.
  const [draft, setDraft] = useState<string | null>(null);
  const inputId = useId();
  const hintId = useId();

  // Blank (no draft, nothing stored) is not an error: the Trip just is not complete yet.
  const blank = draft === null ? loadLb === null : draft.trim() === "";
  const draftLb = draft === null ? loadLb : parseLb({ text: draft, unit });
  const invalid = !blank && draftLb === null;
  const otherUnit: WeightUnit = unit === "lb" ? "kg" : "lb";

  function commit() {
    if (draft === null) return;
    if (draft.trim() === "") {
      // Clearing the field clears the weight; the Trip waits for a new one.
      editTrip({ loadLb: null });
      setDraft(null);
      return;
    }
    const lb = parseLb({ text: draft, unit });
    if (lb === null) return;
    editTrip({ loadLb: lb });
    setDraft(null);
  }

  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={inputId}>Load weight</Label>
      <InputGroup>
        <InputGroupInput
          id={inputId}
          inputMode="decimal"
          autoComplete="off"
          aria-invalid={invalid}
          aria-describedby={hintId}
          placeholder={EXAMPLE[unit]}
          aria-required
          value={
            draft ?? (loadLb === null ? "" : numberFormat.format(toUnit({ lb: loadLb, unit })))
          }
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              // Stop the form's implicit submit: it would click the first button (a preset).
              e.preventDefault();
              commit();
            }
            if (e.key === "Escape") setDraft(null);
          }}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupText>{unit}</InputGroupText>
        </InputGroupAddon>
      </InputGroup>
      <p
        id={hintId}
        className={cn("text-xs", invalid ? "text-destructive" : "text-muted-foreground")}
      >
        {invalid
          ? `Enter a weight from 0 to ${numberFormat.format(maxIn(unit))} ${unit}.`
          : draftLb === null
            ? "Freight only, without tractor and trailer. Needed to plan."
            : `Freight only, without tractor and trailer · ${numberFormat.format(
                toUnit({ lb: draftLb, unit: otherUnit }),
              )} ${otherUnit}`}
      </p>
    </div>
  );
}
