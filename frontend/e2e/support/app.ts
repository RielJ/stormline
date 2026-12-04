import { expect, type Page, type Response } from "@playwright/test";

import type { PlanRequest, PlanResponse } from "@/shared/api/types";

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
 * Opens the app at the recorded time with a blank base map. The map tiles are the only
 * request that would leave the machine, and a plain background keeps colour checks on the
 * deck.gl layers exact.
 */
export async function openApp(
  page: Page,
  { style = BLANK_STYLE }: { style?: object } = {},
): Promise<void> {
  await page.clock.setFixedTime(BROWSER_NOW);
  await page.route("https://tiles.openfreemap.org/**", (route) =>
    route.request().url().includes("/styles/") ? route.fulfill({ json: style }) : route.abort(),
  );
  await page.goto("/");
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

/** Clicks the Woodridge → Denver Demo preset and returns its Trip plan. */
export async function planWoodridgeDenver(page: Page): Promise<PlanResponse> {
  const plan = nextPlan(page);
  await page.getByRole("button", { name: /Woodridge, IL → Denver, CO/ }).click();
  return plan;
}

/** Types a Load weight in lb, commits it with Enter and returns the new Trip plan. */
export async function setLoadWeight(page: Page, loadLb: number): Promise<PlanResponse> {
  const plan = nextPlan(page, (request) => request.load_lb === loadLb);
  const field = page.getByLabel("Load weight", { exact: true });
  await field.fill(loadLb.toLocaleString("en-US"));
  await field.press("Enter");
  return plan;
}

/** The Recommendation card's route switcher buttons, best first (Route A, B, C). */
export function routeSwitcher(page: Page) {
  return page
    .getByRole("complementary", { name: "Recommended route" })
    .getByRole("group", { name: "Show route details" })
    .getByRole("button");
}

/**
 * The shown Route's detail in the Recommendation card. Its accessible name starts with the
 * Route letter ("Route A: 987 mi, …"); it follows the switcher and the lanes.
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
  await expect(routeSwitcher(page).nth(index)).toHaveAttribute("aria-pressed", "true");
  return routeDetail(page);
}

/** One Level miles row of a Route detail, e.g. "Severe 125.0 mi". */
export function levelMilesRow(detail: ReturnType<typeof routeDetail>, label: string) {
  return detail
    .getByRole("list", { name: "Level miles" })
    .getByRole("listitem")
    .filter({ hasText: new RegExp(`^${label}`) });
}
