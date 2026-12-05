import { expect, test, type Page } from "@playwright/test";

import { RISK_STYLES } from "@/features/risk/risk-style";
import type { PlanResponse } from "@/shared/api/types";

import { ambientMap, expectAmbientCount, expectAmbientPockets } from "./support/ambient";
import { gotoWoodridgeDenver, openApp, placeField, routeSwitcher, tripEditor } from "./support/app";
import { expectColorAt, pointOnRouteOnly } from "./support/map";
import {
  driveButton,
  exitPlayback,
  playbackPill,
  recommendedRoute,
  sideCards,
  truckCard,
} from "./support/playback";
import {
  clickableCheckpoints,
  focusRouteButton,
  keyNodePins,
  projectorFromPins,
  showAllCheckpoints,
} from "./support/routes";

/**
 * Flow 6 steps 4 to 8: the one full-motion smoke test. It runs in Chromium only (no
 * @cross-browser tag) with reduced motion off, and it acts while motion is still running.
 * Every wait is for a final-state locator; nothing waits for animation time.
 */
test.use({ viewport: { width: 1920, height: 1080 }, reducedMotion: "no-preference" });

/** route-layer.ts draws the selected Route in this blue. */
const SELECTED_BLUE = [37, 99, 235];
const WOODRIDGE = { label: "Woodridge, IL", lat: 41.747, lon: -88.0503, country: "US" };

function main(page: Page) {
  return page.locator("main");
}

function isPlan(url: string): boolean {
  return new URL(url).pathname === "/api/plan";
}

/**
 * The centres of a Route's key-node pins once the camera rests: two reads 250 ms apart
 * agree. The pins are HTML markers that move only with the camera, so the micro-trips that
 * keep driving with motion on do not hold this up (unlike a screenshot comparison).
 */
async function restingPins(page: Page, routeId: string): Promise<{ x: number; y: number }[]> {
  const read = async () => {
    const centres: { x: number; y: number }[] = [];
    for (const pin of await keyNodePins(page, routeId).all()) {
      const box = await pin.boundingBox();
      if (box) centres.push({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
    }
    return centres;
  };
  let previous: { x: number; y: number }[] = [];
  let current: { x: number; y: number }[] = [];
  await expect
    .poll(
      async () => {
        previous = current;
        current = await read();
        return (
          current.length > 0 &&
          current.length === previous.length &&
          current.every((c, i) => {
            const p = previous[i];
            return p !== undefined && Math.hypot(c.x - p.x, c.y - p.y) < 0.5;
          })
        );
      },
      { message: "The camera comes to rest", timeout: 15_000, intervals: [250] },
    )
    .toBe(true);
  return current;
}

/** The result surfaces: the Trip card, the Route decision card and the timeline dock. */
function surfaces(page: Page) {
  return {
    trip: page.getByTestId("trip-card"),
    right: page.getByRole("complementary", { name: "Recommended route" }),
    dock: page.getByRole("region", { name: "Route timeline" }),
  };
}

test("Flow 6 step 4: with motion on, the landing's micro-trips move and its pockets drift", async ({
  page,
}) => {
  await openApp(page, { enter: "landing" });
  const map = ambientMap(page);
  await expect(map).toHaveAttribute("data-ambient-motion", "moving");
  await expect(map).toHaveAttribute("data-ambient-trucks", "on");
  await expectAmbientCount(page, { min: 1, max: 12 });
  await expectAmbientPockets(page, { min: 2, max: 7 });
});

test("Flow 6 step 5: the Describe command bar takes text while the camera still moves", async ({
  page,
}) => {
  await openApp(page, { enter: "landing" });
  await page.getByRole("button", { name: "Plan a Trip", exact: true }).click();
  // No wait for the camera: type as soon as the command bar exists.
  const bar = tripEditor(page).getByRole("textbox", { name: "Describe your Trip" });
  const text = "Woodridge IL to Denver CO, 30 hours used";
  await bar.pressSequentially(text);
  await expect(bar).toHaveValue(text);
});

test("Flow 6 step 6: Back to Trip during the morph returns the editor with the draft unchanged", async ({
  page,
}) => {
  await page.route("**/api/geocode/suggest?*", (route) => route.fulfill({ json: [WOODRIDGE] }));
  await openApp(page);
  const origin = placeField(page, "origin");
  await origin.fill("Woodridge");
  await origin.press("Enter");
  await page.getByRole("option", { name: /Woodridge, IL/ }).click();
  await expect(origin).toHaveValue("Woodridge, IL");
  const destination = placeField(page, "destination");
  await destination.fill("Denv");

  await origin.click();
  await page.getByRole("option", { name: "Choose on map" }).click();
  // Press Back to Trip by keyboard at once: a click would wait for the morphing pill to hold
  // still, and the point is to go back before the morph ends.
  await page
    .getByTestId("picking-pill")
    .getByRole("button", { name: "Back to Trip" })
    .press("Enter");

  await expect(tripEditor(page)).toBeVisible();
  await expect(origin).toHaveValue("Woodridge, IL");
  await expect(destination).toHaveValue("Denv");
});

test("Flow 6 step 7: a map click during the reveal jumps to the final state", async ({ page }) => {
  await openApp(page);
  const planned = page.waitForResponse((r) => isPlan(r.url()) && r.ok());
  await gotoWoodridgeDenver(page);
  const plan: PlanResponse = await (await planned).json();

  await expect(main(page)).toHaveAttribute("data-reveal-phase", "revealing");
  // The top edge of the map, clear of the Routes (which run across its middle) and of every
  // surface, so the click lands on the map canvas and selects nothing.
  const canvas = await page.locator(".maplibregl-canvas").boundingBox();
  if (!canvas) throw new Error("The map canvas has no box");
  await page.mouse.click(canvas.x + canvas.width / 2, canvas.y + 40);

  await expect(main(page)).toHaveAttribute("data-reveal-phase", "done");
  await expect(routeSwitcher(page)).toHaveCount(plan.routes.length);
  const { trip, right, dock } = surfaces(page);
  await expect(trip).toBeVisible();
  await expect(right).toBeVisible();
  await expect(dock).toBeVisible();

  // The jump is proven. Beside a Trip plan the micro-trips keep driving with motion on, so
  // the map never holds still for the pixel checks; reduced motion parks them (the colours
  // checked below do not depend on motion).
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(ambientMap(page)).toHaveAttribute("data-ambient-motion", "still");

  // The click stops the camera's fit where it is, which from a fresh page load can leave
  // the Routes too small to tell apart; Focus Route frames the leading one (no motion now).
  await focusRouteButton(page).click();

  // Every Route is drawn; the leading one is selected and blue. Positions are projected from
  // the key-node pins on screen.
  const route = recommendedRoute(plan);
  const project = await projectorFromPins(page, route);
  // Clear of the key-node pins (HTML markers about 20 px across) as well as the Checkpoints.
  const pins: { x: number; y: number }[] = [];
  for (const pin of await keyNodePins(page, route.id).all()) {
    const box = await pin.boundingBox();
    if (box) pins.push({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
  }
  const awayFromPins = (position: [number, number]) => {
    const { x, y } = project(position);
    return pins.every((pin) => Math.hypot(pin.x - x, pin.y - y) > 16);
  };
  const linePlan: PlanResponse = {
    ...plan,
    routes: plan.routes.map((r) =>
      r.id === route.id ? { ...r, polyline: r.polyline.filter(awayFromPins) } : r,
    ),
  };
  await expectColorAt(page, {
    point: pointOnRouteOnly(linePlan, project, route.id),
    color: SELECTED_BLUE,
    what: "The leading Route's line",
  });
  // The selected Route's Checkpoints stand in their Risk colours.
  await showAllCheckpoints(page);
  const fromPins = await projectorFromPins(page, route);
  const clear = (await clickableCheckpoints(page, { route, project: fromPins })).slice(0, 6);
  expect(clear.length).toBeGreaterThan(0);
  for (const { index, point } of clear) {
    const checkpoint = route.checkpoints[index];
    if (!checkpoint) continue;
    await expectColorAt(page, {
      point,
      color: RISK_STYLES[checkpoint.risk_level].color,
      what: `A ${checkpoint.risk_level} Checkpoint at mile ${checkpoint.distance_mi}`,
    });
  }
});

test("Flow 6 step 8: Drive Route, then Exit, brings back the side cards and the earlier view", async ({
  page,
}) => {
  await openApp(page);
  const planned = page.waitForResponse((r) => isPlan(r.url()) && r.ok());
  await gotoWoodridgeDenver(page);
  const plan: PlanResponse = await (await planned).json();
  await expect(main(page)).toHaveAttribute("data-reveal-phase", "done");
  const route = recommendedRoute(plan);
  const { left, right } = sideCards(page);

  const before = await restingPins(page, route.id);
  await driveButton(page, plan, route).click();
  await expect(playbackPill(page)).toBeVisible();
  await expect(truckCard(page)).toBeVisible();
  await expect(left).toBeHidden({ timeout: 15_000 });
  await expect(right).toBeHidden({ timeout: 15_000 });

  await exitPlayback(page);
  await expect(left).toBeVisible();
  await expect(right).toBeVisible();
  await expect(truckCard(page)).toHaveCount(0);
  // The camera returns to the view from before Drive Route: every key-node pin back in place.
  const after = await restingPins(page, route.id);
  expect(after).toHaveLength(before.length);
  for (const [i, a] of before.entries()) {
    const b = after[i];
    if (!b) continue;
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(3);
  }
});
