import { expect, type Page, type Route } from "@playwright/test";

import type { PlanRequest, PlanResponse } from "@/shared/api/types";

import { openApp, tripEditor } from "./app";

// The forecast source pill (ticket 15b). Controls are driven by keyboard: Playwright WebKit
// on macOS sends mouse clicks to the wrong place.

/** The floating forecast source pill above the dock. */
export function forecastPill(page: Page) {
  return page.getByRole("region", { name: "Forecast source" });
}

/** The pill's expand and collapse button: its name is the collapsed source line. */
export function pillToggle(page: Page) {
  return forecastPill(page).getByRole("button", { name: /^(Forecast:|Weather unavailable)/ });
}

/** Expands the pill by keyboard and waits for its expanded state. */
export async function expandPill(page: Page): Promise<void> {
  const toggle = pillToggle(page);
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
}

/** Update forecast, also when it is hidden or inert: for "is not offered" checks. */
export function updateForecastButton(page: Page) {
  return page.getByRole("button", { name: "Update forecast", exact: true, includeHidden: true });
}

/** The browser's own time zone, the one the pill reads the planned time in. */
export function browserTimeZone(page: Page): Promise<string> {
  return page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
}

/** `iso` moved by `ms` (negative: earlier). */
export function shifted(iso: string, ms: number): Date {
  return new Date(Date.parse(iso) + ms);
}

/**
 * What a plan route does with a request: `first` gets the real Trip plan, may change it and
 * may move the browser clock before the page receives it; later requests are `then`'s.
 */
type PlanRouting = {
  /** Called with the real first Trip plan; returns the plan the page receives. */
  first: (plan: PlanResponse) => Promise<PlanResponse> | PlanResponse;
  /** Handles every later POST /api/plan; by default it goes to the backend. */
  then?: (route: Route) => Promise<void>;
};

/**
 * Routes POST /api/plan and returns the bodies sent, in order. The first Trip plan passes
 * through `first` (fetched from the backend, then fulfilled), so a test can move the browser
 * clock relative to its `stale_at` before the pill ever renders.
 */
export async function routePlans(page: Page, { first, then }: PlanRouting) {
  const sent: PlanRequest[] = [];
  const plans: PlanResponse[] = [];
  await page.route("**/api/plan", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    sent.push(route.request().postDataJSON() as PlanRequest);
    if (sent.length > 1) return then ? then(route) : route.continue();
    const response = await route.fetch();
    const plan = await first(await response.json());
    plans.push(plan);
    return route.fulfill({ response, json: plan });
  });
  return { sent, plans };
}

/** The first routed Trip plan, once the page has it. */
export async function firstPlan(plans: PlanResponse[]): Promise<PlanResponse> {
  await expect.poll(() => plans.length).toBe(1);
  const plan = plans[0];
  if (!plan) throw new Error("No Trip plan was routed");
  return plan;
}

/** Opens the app past the landing, cancels the editor and plans Woodridge → Denver, by keyboard. */
export async function planPresetByKeyboard(page: Page): Promise<void> {
  await openApp(page, { enter: "landing" });
  await page.getByRole("button", { name: "Plan a Trip", exact: true }).press("Enter");
  const editor = tripEditor(page);
  await expect(editor).toBeVisible();
  const map = editor
    .getByRole("group", { name: "Editor mode" })
    .getByRole("button", { name: "Map", exact: true });
  if ((await map.getAttribute("aria-pressed")) !== "true") await map.press("Enter");
  await expect(map).toHaveAttribute("aria-pressed", "true");
  await expect(editor.getByRole("textbox", { name: "Describe your Trip" })).toHaveCount(0);
  await editor.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(editor).toBeHidden();
  await page.getByRole("button", { name: /Woodridge, IL → Denver, CO/ }).press("Enter");
}

/** From the landing: Demo Trips, then Run demo on the first preset, by keyboard. */
export async function runDemoByKeyboard(page: Page): Promise<void> {
  await openApp(page, { enter: "landing" });
  await page.getByRole("button", { name: "Demo Trips", exact: true }).press("Enter");
  await page
    .getByRole("dialog", { name: "Demo Trips" })
    .getByRole("button", { name: "Run demo" })
    .first()
    .press("Enter");
}

/** A gate for a routed request: `release()` lets the held handler go on. */
export function gate(): { held: Promise<void>; release: () => void } {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { held, release };
}
