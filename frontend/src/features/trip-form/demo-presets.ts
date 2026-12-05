import type { Place } from "@/shared/api/types";

export type DemoPreset = {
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
export const DEMO_PRESETS = [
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
] as const satisfies readonly DemoPreset[];

export type DemoPresetId = (typeof DEMO_PRESETS)[number]["id"];
