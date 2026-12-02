import { Button } from "@/shared/ui/button";
import { nextHourLocal } from "@/shared/lib/local-time";
import type { Place } from "@/shared/api/types";
import { useTripStore } from "@/features/trip-form/trip-store";

type DemoPreset = {
  id: string;
  label: string;
  origin: Place;
  destination: Place;
  /** The origin's time zone, for the default departure (next full hour). */
  timeZone: string;
  /** Suggested Load weight that shows a Load rule at work. */
  loadLb: number;
};

const CHICAGO: Place = { label: "Chicago, IL", lat: 41.8781, lon: -87.6298 };

/** Demo presets: Chicago-area Trips; coordinates match the recorded routing fixtures. */
const DEMO_PRESETS: readonly DemoPreset[] = [
  {
    id: "woodridge-denver",
    label: "Woodridge, IL → Denver, CO",
    origin: { label: "Woodridge, IL", lat: 41.747, lon: -88.0503 },
    destination: { label: "Denver, CO", lat: 39.7392, lon: -104.9903 },
    timeZone: "America/Chicago",
    loadLb: 42_000,
  },
  {
    id: "chicago-minneapolis",
    label: "Chicago, IL → Minneapolis, MN",
    origin: CHICAGO,
    destination: { label: "Minneapolis, MN", lat: 44.9778, lon: -93.265 },
    timeZone: "America/Chicago",
    loadLb: 25_000,
  },
  {
    id: "chicago-dallas",
    label: "Chicago, IL → Dallas, TX",
    origin: CHICAGO,
    destination: { label: "Dallas, TX", lat: 32.7767, lon: -96.797 },
    timeZone: "America/Chicago",
    loadLb: 35_000,
  },
  {
    id: "chicago-toronto",
    label: "Chicago, IL → Toronto, ON",
    origin: CHICAGO,
    destination: { label: "Toronto, ON", lat: 43.6532, lon: -79.3832 },
    timeZone: "America/Chicago",
    loadLb: 20_000,
  },
];

function formatLoad(lb: number): string {
  return `${lb.toLocaleString("en-US")} lb`;
}

export function Presets() {
  const setTrip = useTripStore((s) => s.setTrip);

  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium">Demo presets</span>
      <div className="flex flex-wrap gap-2">
        {DEMO_PRESETS.map((preset) => (
          <Button
            key={preset.id}
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              setTrip({
                origin: preset.origin,
                destination: preset.destination,
                departureLocal: nextHourLocal(preset.timeZone),
                loadLb: preset.loadLb,
              })
            }
          >
            {preset.label}
            <span className="text-muted-foreground">· {formatLoad(preset.loadLb)}</span>
          </Button>
        ))}
      </div>
    </div>
  );
}
