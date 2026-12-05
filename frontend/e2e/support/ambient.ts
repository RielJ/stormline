import { expect, type Locator, type Page } from "@playwright/test";

import { nextPlan, tripEditor } from "./app";
import type { PlanResponse } from "@/shared/api/types";

/**
 * The map container, which carries the ambient layer's state for tests:
 * - `data-ambient-trucks="on"` while any micro-trip shows,
 * - `data-ambient-motion`: `moving`, or `still` under reduced motion,
 * - `data-ambient-count`: the micro-trips shown (or fading in),
 * - `data-ambient-pockets`: the weather pockets shown (or fading in).
 */
export function ambientMap(page: Page): Locator {
  return page.locator(".maplibregl-map");
}

/** Waits until the micro-trip count is between `min` and `max` (inclusive). */
export async function expectAmbientCount(
  page: Page,
  { min, max }: { min: number; max: number },
): Promise<void> {
  await expect(ambientMap(page)).toHaveAttribute("data-ambient-count", countIn(min, max));
}

/** Waits until the pocket count is between `min` and `max` (inclusive). */
export async function expectAmbientPockets(
  page: Page,
  { min, max }: { min: number; max: number },
): Promise<void> {
  await expect(ambientMap(page)).toHaveAttribute("data-ambient-pockets", countIn(min, max));
}

/** A pattern matching the whole numbers `min` to `max` (single digits only). */
function countIn(min: number, max: number): RegExp {
  if (min < 0 || max > 9 || min > max) throw new Error(`Unsupported range ${min}..${max}`);
  return new RegExp(`^[${min}-${max}]$`);
}

/**
 * Records every request the page makes from now on. `unexpected()` lists the ones that are
 * not an app asset (same origin, outside `/api/`), the map style or `/api/health`.
 */
export function recordRequests(page: Page): { unexpected(): string[] } {
  const urls: string[] = [];
  page.on("request", (request) => urls.push(request.url()));
  return {
    unexpected() {
      const app = new URL(page.url()).origin;
      return urls.filter((raw) => {
        const url = new URL(raw);
        if (url.protocol === "data:" || url.protocol === "blob:") return false;
        if (url.origin === app)
          return url.pathname.startsWith("/api/") && url.pathname !== "/api/health";
        return !(url.hostname === "tiles.openfreemap.org" && url.pathname.startsWith("/styles/"));
      });
    },
  };
}

/**
 * `planWoodridgeDenver` driven by the keyboard: Cancel the on-load editor, then the
 * Woodridge → Denver Demo preset, each pressed with Enter. The @cross-browser tests use
 * it because Playwright's WebKit on macOS 26 delivers mouse clicks to wrong coordinates.
 */
export async function planWoodridgeDenverByKeyboard(page: Page): Promise<PlanResponse> {
  const editor = tripEditor(page);
  await editor.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(editor).toBeHidden();
  const plan = nextPlan(page);
  await page.getByRole("button", { name: /Woodridge, IL → Denver, CO/ }).press("Enter");
  return plan;
}
