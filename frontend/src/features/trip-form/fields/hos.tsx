import { useId, useState } from "react";

import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { Switch } from "@/shared/ui/switch";
import { useTripStore } from "@/features/trip-form/trip-store";
import { MAX_DRIVEN_H, MAX_SINCE_BREAK_H } from "@/features/trip-form/url-trip";

/**
 * Hours of Service (ADR-0007): the switch, on by default (off plans no Rest stops), and the
 * hours the driver has already used, which move the first Break and Off-duty period forward.
 */
export function Hos() {
  const hos = useTripStore((s) => s.hos);
  const driven = useTripStore((s) => s.hosDrivenH);
  const sinceBreak = useTripStore((s) => s.hosSinceBreakH);
  const setTrip = useTripStore((s) => s.setTrip);
  const switchId = useId();
  const hintId = useId();

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={switchId}>Hours of Service</Label>
        <Switch
          id={switchId}
          checked={hos}
          aria-describedby={hintId}
          onCheckedChange={(checked) => setTrip({ hos: checked })}
        />
      </div>
      {hos ? (
        <div className="grid grid-cols-2 gap-2">
          <HoursField
            label="Driven this shift"
            value={driven}
            max={MAX_DRIVEN_H}
            describedBy={hintId}
            onCommit={(h) => setTrip({ hosDrivenH: h, hosSinceBreakH: Math.min(sinceBreak, h) })}
          />
          <HoursField
            label="Since last Break"
            value={sinceBreak}
            max={Math.min(MAX_SINCE_BREAK_H, driven)}
            describedBy={hintId}
            onCommit={(h) => setTrip({ hosSinceBreakH: h })}
          />
        </div>
      ) : null}
      <p id={hintId} className="text-sm text-muted-foreground">
        {hos ? hosHint(driven, sinceBreak) : "Off: ETAs count driving time only."}
      </p>
    </div>
  );
}

/** What the hours mean for the first shift, e.g. "Break in 5 h, Off-duty period in 6 h." */
function hosHint(driven: number, sinceBreak: number): string {
  if (driven === 0) {
    return "Rested driver: 30-min Break after 8 h of driving, 10-h Off-duty period after 11 h.";
  }
  const offDutyIn = MAX_DRIVEN_H - driven;
  const breakIn = MAX_SINCE_BREAK_H - sinceBreak;
  if (offDutyIn === 0) return "Shift used up: the trip starts with a 10-h Off-duty period.";
  const offDuty = `Off-duty period in ${formatHours(offDutyIn)}`;
  return breakIn < offDutyIn
    ? `Break in ${formatHours(breakIn)}, ${offDuty}. Then the usual 8 h / 11 h.`
    : `${offDuty} (no Break needed first). Then the usual 8 h / 11 h.`;
}

function formatHours(h: number): string {
  return h === 0 ? "0 h (at the origin)" : `${h} h`;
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
