import { Coffee, Moon, type LucideIcon } from "lucide-react";

import type { RestStop } from "@/shared/api/types";

export type RestKind = RestStop["kind"];

type Rgb = [number, number, number];

export type RestStopStyle = {
  label: string;
  icon: LucideIcon;
  /** Pin image for deck.gl's IconLayer (an SVG data URL). */
  pinUrl: string;
};

/** Pin image size in px; the tip is at the bottom centre. */
export const PIN_WIDTH = 48;
export const PIN_HEIGHT = 64;

// Teal and slate stay clear of the Risk-level colours (green, yellow, orange, red, purple, grey)
// and the Route colours (blue, slate-500, orange).
const BREAK_RGB: Rgb = [13, 148, 136];
const OFF_DUTY_RGB: Rgb = [30, 41, 59];

// A pause sign for a Break, a crescent moon for an Off-duty period, inside a white disc.
const PAUSE_GLYPH = (fill: string) =>
  `<rect x="9.4" y="8.6" width="2" height="6.8" rx="0.6" fill="${fill}"/>` +
  `<rect x="12.6" y="8.6" width="2" height="6.8" rx="0.6" fill="${fill}"/>`;
const MOON_GLYPH = (fill: string) =>
  `<path d="M13.6 8.2a4 4 0 1 0 2.6 6.6 3.3 3.3 0 0 1-2.6-6.6z" fill="${fill}"/>`;

function pinUrl({ rgb, glyph }: { rgb: Rgb; glyph: (fill: string) => string }): string {
  const fill = `rgb(${rgb.join(",")})`;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${PIN_WIDTH}" height="${PIN_HEIGHT}" viewBox="0 0 24 32">` +
    `<path d="M12 31C12 31 2.5 19.5 2.5 12a9.5 9.5 0 0 1 19 0c0 7.5-9.5 19-9.5 19z" fill="${fill}" stroke="white" stroke-width="1.5"/>` +
    `<circle cx="12" cy="12" r="6" fill="white"/>` +
    glyph(fill) +
    `</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export const REST_STOP_STYLES: Record<RestKind, RestStopStyle> = {
  break: {
    label: "Break",
    icon: Coffee,
    pinUrl: pinUrl({ rgb: BREAK_RGB, glyph: PAUSE_GLYPH }),
  },
  off_duty: {
    label: "Off-duty period",
    icon: Moon,
    pinUrl: pinUrl({ rgb: OFF_DUTY_RGB, glyph: MOON_GLYPH }),
  },
};
