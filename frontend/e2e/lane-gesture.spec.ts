import { expect, test, type Page } from "@playwright/test";

import type { PlanResponse } from "@/shared/api/types";
import { LANE_HOURS } from "@/features/timeline/lane-pieces";
import { openWoodridgeDenver } from "./support/app";
import { recordRequests } from "./support/playback";

/**
 * The dock's lane gesture (route-dock.tsx `Board`): a click on a lane track selects its Route,
 * a drag past the click slop scrubs the hour instead. Every pointer action lands on a lane
 * track (`[role=img][data-route]`), never on a lane label button, which selects on its own
 * click without going through the gesture.
 */

/** The dock's lane track for `routeId`: where every pointer action goes. */
function laneTrack(page: Page, routeId: string) {
  return page.getByTestId("route-dock").locator(`[role="img"][data-route="${routeId}"]`);
}

/**
 * Asserts that `routeId`'s lane label button is the one pressed lane. The lane buttons are
 * read only for their `aria-pressed`; the locator is strict, so two pressed lanes fail too.
 */
async function expectPressed(page: Page, routeId: string) {
  await expect(
    page.getByTestId("route-dock").locator('button[data-route][aria-pressed="true"]'),
  ).toHaveAttribute("data-route", routeId);
}

/** 29, 30 or 31: hour 30 give or take one. */
const AROUND_30 = /^(29|30|31)$/;

/** A point on `routeId`'s lane track, at the middle of `hour` and halfway down the lane. */
async function trackPoint(page: Page, routeId: string, hour: number) {
  const box = await laneTrack(page, routeId).boundingBox();
  if (!box) throw new Error(`Route ${routeId}'s lane track is not on the page`);
  return {
    x: box.x + (box.width * (hour + 0.5)) / LANE_HOURS,
    y: box.y + box.height / 2,
  };
}

const letterOf = (plan: PlanResponse, routeId: string) =>
  String.fromCharCode(65 + plan.routes.findIndex((r) => r.id === routeId));

test("the dock's lane tracks: a click selects and toggles back, a jitter still selects, a drag scrubs without selecting", async ({
  page,
}) => {
  const plan = await openWoodridgeDenver(page);
  const recId = plan.recommendation.route_id;
  const others = plan.routes.filter((r) => r.id !== recId).map((r) => r.id);
  expect(others.length, "the fixture plan has two Routes besides the Recommended one").toBe(2);
  const [clicked, dragged] = others as [string, string];

  const thumb = page.getByRole("slider", { name: "Hours after departure" });
  const card = page.getByTestId("route-hover-card");
  await expect(laneTrack(page, clicked)).toBeVisible();
  await expect(thumb).toHaveAttribute("aria-valuenow", "0");
  await expectPressed(page, recId);

  await test.step("a click on a lane track selects its Route and keeps the hour", async () => {
    // At hour 30's place: a click that moved the hour would show it.
    const point = await trackPoint(page, clicked, 30);
    await page.mouse.click(point.x, point.y);
    await expectPressed(page, clicked);
    await expect(thumb).toHaveAttribute("aria-valuenow", "0");
  });

  await test.step("a second click on the same lane track goes back to the Recommended route", async () => {
    const point = await trackPoint(page, clicked, 20);
    await page.mouse.click(point.x, point.y);
    await expectPressed(page, recId);
    await expect(thumb).toHaveAttribute("aria-valuenow", "0");
  });

  await test.step("a 2 px jitter between down and up still selects and keeps the Route card", async () => {
    const point = await trackPoint(page, clicked, 12);
    await page.mouse.move(point.x, point.y);
    await expect(card).toBeVisible();
    await expect(card).toHaveAccessibleName(`Route ${letterOf(plan, clicked)} summary`);
    await page.mouse.down();
    await page.mouse.move(point.x + 2, point.y);
    await page.mouse.up();
    await expectPressed(page, clicked);
    await expect(card).toBeVisible();
    await expect(card).toHaveAccessibleName(`Route ${letterOf(plan, clicked)} summary`);
    await expect(thumb).toHaveAttribute("aria-valuenow", "0");
  });

  await test.step("a drag past the click slop hides the Route card, scrubs to 30 h and never selects, with no request", async () => {
    // The Heatmap has arrived, so any request from here on would come from the scrub.
    await expect(page.getByRole("status", { name: "Loading Heatmap" })).toHaveCount(0, {
      timeout: 15_000,
    });
    const requests = recordRequests(page);
    const start = await trackPoint(page, dragged, 6);
    const end = await trackPoint(page, dragged, 30);
    await page.mouse.move(start.x, start.y);
    await expect(card).toHaveAccessibleName(`Route ${letterOf(plan, dragged)} summary`);
    await page.mouse.down();
    // Just past the 4 px slop: the drag has begun and the card is gone, before mouse up.
    await page.mouse.move(start.x + 8, start.y);
    await expect(card).toBeHidden();
    // One step: under software WebGL each pointer move waits for a rendered frame.
    await page.mouse.move(end.x, end.y);
    await expect(thumb).toHaveAttribute("aria-valuenow", AROUND_30);
    await expect(card).toBeHidden();
    await page.mouse.up();
    await expectPressed(page, clicked);
    await expect(thumb).toHaveAttribute("aria-valuenow", AROUND_30);
    expect(requests.stop()).toEqual([]);
  });
});
