import { useId, useState } from "react";

import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { Switch } from "@/shared/ui/switch";
import { FieldInfo } from "@/features/trip-form/fields/field-info";
import { editTrip, useEditedTrip } from "@/features/trip-form/trip-store";
import { MAX_DRIVEN_H, MAX_SINCE_BREAK_H } from "@/features/trip-form/url-trip";

/**
 * Hours of Service (ADR-0007): the switch, on by default (off plans no Rest stops), and the
 * hours the driver has already used, which move the first Break and Off-duty period forward.
 */
export function Hos() {
  const hos = useEditedTrip((t) => t.hos);
  const driven = useEditedTrip((t) => t.hosDrivenH);
  const sinceBreak = useEditedTrip((t) => t.hosSinceBreakH);
  const switchId = useId();
  const purposeId = useId();
  const hintId = useId();

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-1.5">
            <Label htmlFor={switchId}>Hours of Service</Label>
            <FieldInfo label="Hours of Service">
              <p>
                US federal rules limit how long a truck driver may drive before resting. With this
                on, the plan adds Rest stops:
              </p>
              <ul className="list-disc space-y-1 pl-4">
                <li>a 30-min Break after 8 h of driving</li>
                <li>
                  a 10-h Off-duty period after 11 h of driving, after which driving hours count from
                  zero
                </li>
              </ul>
              <p>
                If the driver has already driven today, enter those hours so the first Rest stops
                come sooner.
              </p>
              <p className="text-muted-foreground">Turn it off to plan without Rest stops.</p>
            </FieldInfo>
          </div>
          <p id={purposeId} className="text-xs text-muted-foreground">
            Adds the rest stops US law requires, so arrival times are realistic.
          </p>
        </div>
        <Switch
          id={switchId}
          checked={hos}
          aria-describedby={`${purposeId} ${hintId}`}
          onCheckedChange={(checked) => editTrip({ hos: checked })}
        />
      </div>
      {hos ? (
        <div className="grid grid-cols-2 gap-2">
          <HoursField
            label="Driven so far this shift"
            value={driven}
            max={MAX_DRIVEN_H}
            describedBy={hintId}
            onCommit={(h) => editTrip({ hosDrivenH: h, hosSinceBreakH: Math.min(sinceBreak, h) })}
          />
          <HoursField
            label="Driven since the last Break"
            value={sinceBreak}
            max={Math.min(MAX_SINCE_BREAK_H, driven)}
            describedBy={hintId}
            onCommit={(h) => editTrip({ hosSinceBreakH: h })}
          />
        </div>
      ) : null}
      <p
        id={hintId}
        className="rounded-lg border bg-background/60 px-3 py-2 text-sm text-muted-foreground"
      >
        {hos
          ? hosHint(driven, sinceBreak)
          : "No Rest stops are planned. Arrival times count driving only."}
      </p>
    </div>
  );
}

/** When the first Rest stops come, e.g. "First Break in 6 h, first Off-duty period in 8 h." */
function hosHint(driven: number, sinceBreak: number): string {
  if (driven === 0) {
    return "First 30-min Break after 8 h of driving, first 10-h Off-duty period after 11 h.";
  }
  const offDutyIn = MAX_DRIVEN_H - driven;
  const breakIn = MAX_SINCE_BREAK_H - sinceBreak;
  if (offDutyIn === 0)
    return "No driving left this shift: the Trip starts with a 10-h Off-duty period.";
  if (breakIn === 0) {
    return `The Trip starts with a 30-min Break, then the first Off-duty period in ${offDutyIn} h.`;
  }
  return breakIn < offDutyIn
    ? `First Break in ${breakIn} h, first Off-duty period in ${offDutyIn} h.`
    : `First Off-duty period in ${offDutyIn} h, before a Break is due.`;
}

type HoursFieldProps = {
  label: string;
  value: number;
  max: number;
  describedBy: string;
  onCommit: (hours: number) => void;
};

/** Hours from 0 to `max` in half-hour steps; a typed value is clamped when it is committed. */
function HoursField({ label, value, max, describedBy, onCommit }: HoursFieldProps) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const n = Number(draft);
    const hours = draft.trim() === "" || !Number.isFinite(n) ? 0 : n;
    onCommit(Math.min(max, Math.max(0, Math.round(hours * 2) / 2)));
    setDraft(null);
  };
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id} className="text-xs font-normal text-muted-foreground">
        {label}
      </Label>
      <div className="relative">
        <Input
          id={id}
          type="number"
          inputMode="decimal"
          min={0}
          max={max}
          step={0.5}
          // Nothing to set while the cap is 0 (no hours driven yet).
          disabled={max === 0}
          aria-describedby={describedBy}
          className="pr-7 tabular-nums"
          value={draft ?? String(value)}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
          }}
        />
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 right-2.5 grid place-items-center text-sm text-muted-foreground"
        >
          h
        </span>
      </div>
    </div>
  );
}
