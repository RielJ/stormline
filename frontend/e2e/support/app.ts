import { expect, type Page, type Response } from "@playwright/test";

import type { PlanRequest, PlanResponse } from "@/shared/api/types";
import { landingAtLoad } from "@/features/landing/landing-store";

/**
 * Half an hour before the recorded departure. The Woodridge → Denver preset departs at the
 * next full hour in the origin zone, so it plans 2026-12-03 08:00 America/Chicago
 * (14:00Z), the routing recordings' `departAt`. The E2E backend's clock starts at
 * 12:00Z (core.testing.RECORDED_NOW), so this departure is in its window too.
 */
export const BROWSER_NOW = new Date("2026-12-03T13:30:00Z");

/** A blank map style: no tile, glyph or sprite requests, and a plain background. */
export const BLANK_STYLE = {
  version: 8,
  sources: {},
  layers: [{ id: "background", type: "background", paint: { "background-color": "#f8fafc" } }],
};

/**
 * Where `openApp` leaves a page that shows the landing:
 * - `map` (default): presses Plan a Trip, then switches the Trip editor to Map mode, the
 *   state the older specs expect (they were written for an editor that opened on load).
 * - `describe`: presses Plan a Trip and stops there, on the Describe command bar.
 * - `landing`: stays on the landing.
 */
export type EnterApp = "map" | "describe" | "landing";

/**
 * Opens the app at the recorded time with a blank base map. The map tiles are the only
 * request that would leave the machine, and a plain background keeps colour checks on the
 * deck.gl layers exact. `path` opens a link, e.g. `/?from=…`.
 *
 * It returns once GET /api/health has answered, so the waking-server card no longer covers
 * the map: the Trip editor sits above that card, so a test could otherwise fill the editor
 * and then click the card instead of the map. `awake: false` returns right after the page
 * loads, for tests of the waking-server state itself.
 *
 * A page whose URL holds no Trip values shows the landing; `enter` says how far past it to
 * go. A link with Trip values skips the landing, and `enter` is ignored.
 */
export async function openApp(
  page: Page,
  {
    style = BLANK_STYLE,
    path = "/",
    awake = true,
    enter = "map",
  }: { style?: object; path?: string; awake?: boolean; enter?: EnterApp } = {},
): Promise<void> {
  await page.clock.setFixedTime(BROWSER_NOW);
  await page.route("https://tiles.openfreemap.org/**", (route) =>
    route.request().url().includes("/styles/") ? route.fulfill({ json: style }) : route.abort(),
  );
  const healthy = awake
    ? page.waitForResponse((r) => new URL(r.url()).pathname === "/api/health" && r.ok())
    : null;
  await page.goto(path);
  await healthy;
  if (enter === "landing" || !landingAtLoad(new URL(path, "http://e2e.test").search)) return;
  if (awake) {
    await page.getByRole("button", { name: "Plan a Trip", exact: true }).click();
  } else {
    // The waking-server card still covers the hero, so open the editor with its `/`
    // shortcut, which also leaves the landing (in Map mode, like Edit Trip).
    await page.keyboard.press("/");
  }
  const editor = tripEditor(page);
  await expect(editor).toBeVisible();
  const mode = editor
    .getByRole("group", { name: "Editor mode" })
    .getByRole("button", { name: enter === "map" ? "Map" : "Describe", exact: true });
  // Clicked only to switch: a click would also take focus from the command bar.
  if ((await mode.getAttribute("aria-pressed")) === "true") return;
  await mode.click();
  await expect(mode).toHaveAttribute("aria-pressed", "true");
  // With motion on, the old mode cross-fades out; wait until it has left so its controls
  // (a second Cancel) are gone.
  const left =
    enter === "map"
      ? editor.getByRole("textbox", { name: "Describe your Trip" })
      : editor.getByRole("form", { name: "Trip inputs" });
  await expect(left).toHaveCount(0);
}

/** From the landing (a bare URL after a reload), presses Plan a Trip and waits for the editor. */
export async function enterPlanner(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Plan a Trip", exact: true }).click();
  await expect(tripEditor(page)).toBeVisible();
}

/** Resolves with the next POST /api/plan response whose request matches `matches`. */
export function nextPlan(
  page: Page,
  matches: (request: PlanRequest) => boolean = () => true,
): Promise<PlanResponse> {
  return page
    .waitForResponse(
      (response: Response) =>
        response.url().endsWith("/api/plan") &&
        response.request().method() === "POST" &&
        matches(response.request().postDataJSON()),
    )
    .then(async (response) => {
      expect(response.status()).toBe(200);
      return response.json();
    });
}

/** The Trip editor dialog. */
export function tripEditor(page: Page) {
  return page.getByRole("dialog", { name: "Trip editor" });
}

/**
 * Closes the open Trip editor with Cancel. `openApp` leaves a page with no Trip values in
 * the editor (past the landing), so call this after it before using the page behind it.
 */
export async function cancelEditor(page: Page): Promise<void> {
  const editor = tripEditor(page);
  await editor.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(editor).toBeHidden();
}

/**
 * Cancels the editor `openApp` opened past the landing, then clicks the Woodridge → Denver Demo
 * preset and returns its Trip plan. Call it on a freshly opened page; with the editor
 * already closed, use `runWoodridgeDenver`.
 */
export async function planWoodridgeDenver(page: Page): Promise<PlanResponse> {
  await cancelEditor(page);
  return runWoodridgeDenver(page);
}

/** Clicks the Woodridge → Denver Demo preset (editor closed) and returns its Trip plan. */
export function runWoodridgeDenver(page: Page): Promise<PlanResponse> {
  const plan = nextPlan(page);
  return page
    .getByRole("button", { name: /Woodridge, IL → Denver, CO/ })
    .click()
    .then(() => plan);
}

/** The Trip editor's primary action: "Plan Trip", or "Re-plan Trip" for an edited submission. */
export function planTripButton(page: Page) {
  return tripEditor(page).getByRole("button", { name: /^(Plan|Re-plan) Trip$/ });
}

/** Opens the Trip editor on the submitted Trip with the Trip card's Edit Trip. */
export async function editTrip(page: Page) {
  await page
    .getByRole("region", { name: "Trip" })
    .getByRole("button", { name: "Edit Trip" })
    .click();
  const editor = tripEditor(page);
  await expect(editor).toBeVisible();
  return editor;
}

/**
 * Edit Trip, types a Load weight in lb and commits it with Enter (which never plans), then
 * presses Re-plan Trip and returns the new Trip plan.
 */
export async function setLoadWeight(page: Page, loadLb: number): Promise<PlanResponse> {
  const editor = await editTrip(page);
  const field = editor.getByLabel("Load weight", { exact: true });
  await field.fill(loadLb.toLocaleString("en-US"));
  await field.press("Enter");
  const plan = nextPlan(page, (request) => request.load_lb === loadLb);
  await editor.getByRole("button", { name: "Re-plan Trip", exact: true }).click();
  return plan;
}

/** A Trip editor place field by its `data-trip-field`. */
export function placeField(page: Page, field: "origin" | "destination") {
  return tripEditor(page).locator(`[data-trip-field="${field}"]`);
}

/** Types `text` in a place field (no request) and presses Enter, which sends one search. */
export async function searchPlace(
  page: Page,
  field: "origin" | "destination",
  text: string,
): Promise<void> {
  const input = placeField(page, field);
  await input.fill(text);
  await input.press("Enter");
}

/** The Route decision card's Route tabs, best first (Route A, B, C). */
export function routeSwitcher(page: Page) {
  return page.getByRole("tablist", { name: "Show route details" }).getByRole("tab");
}

/**
 * The selected Route's panel in the Route decision card. It is named by its tab, so its
 * accessible name starts with the Route letter ("Route A, recommended, worst …"); it follows
 * the tabs and the lanes.
 */
export function routeDetail(page: Page) {
  return page.getByTestId("route-detail");
}

/**
 * Shows one Route's detail by its id and returns the detail. The selection is the Route's
 * id, so it keeps showing that Route when a re-plan changes the ranking.
 */
export async function showRoute(page: Page, plan: PlanResponse, routeId: string) {
  const index = plan.routes.findIndex((r) => r.id === routeId);
  if (index < 0) throw new Error(`The plan has no Route ${routeId}`);
  await routeSwitcher(page).nth(index).click();
  await expect(routeSwitcher(page).nth(index)).toHaveAttribute("aria-selected", "true");
  return routeDetail(page);
}

/** One Level miles row of a Route detail, e.g. "Severe 125.0 mi". */
export function levelMilesRow(detail: ReturnType<typeof routeDetail>, label: string) {
  return detail
    .getByRole("list", { name: "Level miles" })
    .getByRole("listitem")
    .filter({ hasText: new RegExp(`^${label}`) });
}
