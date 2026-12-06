import { expect, test, type Page } from "@playwright/test";

import { RISK_STYLES } from "@/features/risk/risk-style";
import type { PlanResponse, RiskLevel } from "@/shared/api/types";

import { expectAmbientPockets } from "./support/ambient";
import { gotoWoodridgeDenver, openApp, routeSwitcher, tripEditor, formButton } from "./support/app";
import { expectColorAt, pointOnRouteOnly, projector } from "./support/map";
import { clickableCheckpoints, projectorFromPins, showAllCheckpoints } from "./support/routes";

/** route-layer.ts draws the leading Route in this blue. */
const LEADING_BLUE = [37, 99, 235];

/** A gate for a routed request: `release()` lets the held handler go on. */
function gate(): { held: Promise<void>; release: () => void } {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { held, release };
}

function isPlan(url: string): boolean {
  return new URL(url).pathname === "/api/plan";
}

function isHeatmap(url: string): boolean {
  return new URL(url).pathname.startsWith("/api/heatmap/");
}

function recommendation(page: Page) {
  return page.getByRole("complementary", { name: "Recommended route" });
}

function banner(page: Page) {
  return page.getByRole("status").filter({ hasText: "Demo Trip · Recorded forecast" });
}

/** A button by name, also when it is hidden or inert: for "is not shown" checks. */
function anyButton(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true, includeHidden: true });
}

function main(page: Page) {
  return page.locator("main");
}

/**
 * Opens the app past the landing by keyboard: "Fill in the form instead". The keyboard,
 * because Playwright WebKit on macOS sends mouse clicks to the wrong place.
 */
async function openEditor(page: Page): Promise<void> {
  await openApp(page, { enter: "landing" });
  await formButton(page).press("Enter");
  await expect(tripEditor(page)).toBeVisible();
}

/** Opens the Woodridge → Denver shared link, which plans that Trip. */
async function pressWoodridgeDenver(page: Page): Promise<void> {
  await gotoWoodridgeDenver(page);
}

/** The result surfaces: the Trip card, the right card and the timeline dock. */
function surfaces(page: Page) {
  return {
    trip: page.getByTestId("trip-card"),
    right: recommendation(page),
    dock: page.getByRole("region", { name: "Route timeline" }),
  };
}

test.describe("Trip plan reveal", () => {
  test(
    "Flow 2 step 13 the Heatmap starts after the Trip plan, the pockets leave, and scrubbing makes no request",
    { tag: "@cross-browser" },
    async ({ page }) => {
      const events: string[] = [];
      page.on("response", (r) => {
        if (isPlan(r.url())) events.push("plan response");
      });
      page.on("request", (r) => {
        if (isHeatmap(r.url())) events.push("heatmap request");
      });
      await openEditor(page);
      // 08's decorative weather pockets drift beside the editor until a Trip plan arrives.
      await expectAmbientPockets(page, { min: 1, max: 7 });
      const heatmap = page.waitForResponse((r) => isHeatmap(r.url()) && r.ok());
      await pressWoodridgeDenver(page);
      await heatmap;
      expect(events).toEqual(["plan response", "heatmap request"]);
      await expect(routeSwitcher(page)).toHaveCount(3);
      // 08's decorative weather pockets are gone beside a Trip plan.
      await expectAmbientPockets(page, { min: 0, max: 0 });

      // Scrub the Slider: the Heatmap is preloaded, so nothing is requested.
      const requests: string[] = [];
      page.on("request", (r) => {
        if (new URL(r.url()).pathname.startsWith("/api/")) requests.push(r.url());
      });
      const thumb = page.getByRole("slider", { name: "Hours after departure" });
      await expect(thumb).toHaveAttribute("aria-valuenow", "0");
      await thumb.focus();
      for (let i = 0; i < 6; i++) await thumb.press("ArrowRight");
      await expect(thumb).not.toHaveAttribute("aria-valuenow", "0");
      await thumb.press("End");
      expect(requests).toEqual([]);
    },
  );

  test("the surfaces, the Stormline mark and Share Trip appear only once the reveal is done", async ({
    page,
  }) => {
    const { held, release } = gate();
    await page.route("**/api/plan", async (route) => {
      await held;
      await route.continue();
    });
    await openEditor(page);
    await pressWoodridgeDenver(page);

    await expect(page.getByTestId("waiting-card")).toBeVisible();
    await expect(main(page)).toHaveAttribute("data-reveal-phase", "waiting");
    const { trip, right, dock } = surfaces(page);
    await expect(trip).toBeHidden();
    await expect(right).toBeHidden();
    await expect(dock).toBeHidden();
    await expect(anyButton(page, "Share Trip")).toBeHidden();
    await expect(
      page.getByRole("button", { name: "Stormline, return to landing", includeHidden: true }),
    ).toBeHidden();

    release();
    await expect(main(page)).toHaveAttribute("data-reveal-phase", "done");
    await expect(trip).toBeVisible();
    await expect(right).toBeVisible();
    await expect(dock).toBeVisible();
    await expect(routeSwitcher(page)).toHaveCount(3);
    await expect(page.getByRole("button", { name: "Share Trip", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Stormline, return to landing" })).toBeVisible();
  });

  test("a demo's banner enters with the cards, not with the Waiting card", async ({ page }) => {
    const { held, release } = gate();
    await page.route("**/api/plan", async (route) => {
      await held;
      await route.continue();
    });
    await openApp(page, { enter: "landing" });
    await page.getByRole("button", { name: "Demo Trips", exact: true }).press("Enter");
    await page
      .getByRole("dialog", { name: "Demo Trips" })
      .getByRole("button", { name: "Run demo" })
      .first()
      .press("Enter");

    await expect(page.getByTestId("waiting-card")).toBeVisible();
    await expect(banner(page)).toHaveCount(0);
    await expect(surfaces(page).right).toBeHidden();

    release();
    await expect(main(page)).toHaveAttribute("data-reveal-phase", "done");
    await expect(banner(page)).toBeVisible();
    await expect(surfaces(page).right).toBeVisible();
    await expect(surfaces(page).trip).toBeVisible();
    await expect(surfaces(page).dock).toBeVisible();
  });
});

/** Plans Woodridge → Denver and checks the reveal's final state on the map and in the cards. */
async function expectRevealEndState(page: Page): Promise<void> {
  await openEditor(page);
  const planned = page.waitForResponse((r) => isPlan(r.url()));
  await pressWoodridgeDenver(page);
  const plan: PlanResponse = await (await planned).json();
  await expect(main(page)).toHaveAttribute("data-reveal-phase", "done");
  await expect(routeSwitcher(page)).toHaveCount(plan.routes.length);
  await expect(surfaces(page).trip).toBeVisible();
  await expect(surfaces(page).right).toBeVisible();
  await expect(surfaces(page).dock).toBeVisible();

  const project = await projector(page, plan);
  await expectColorAt(page, {
    // Clear of the key-node pins (about 20 px across) as well as the Checkpoints.
    point: pointOnRouteOnly(plan, project, plan.recommendation.route_id, 14),
    color: LEADING_BLUE,
    what: "The leading Route's line",
  });
  // Every Checkpoint of the selected Route that stands clear of the others, in its Risk
  // colour at full opacity, once Show all Checkpoints is on (ordinary Checkpoints are hidden
  // after the reveal).
  await expectSelectedCheckpointColours(page, plan);
}

/**
 * Turns on Show all Checkpoints and checks, for each Risk level among the selected Route's
 * Checkpoints that stand clear on screen, that one of them is drawn in that level's colour.
 * At least two levels are checked, so a single colour for every dot fails.
 */
async function expectSelectedCheckpointColours(page: Page, plan: PlanResponse): Promise<void> {
  const tabs = routeSwitcher(page);
  const at = await tabs.evaluateAll((all) =>
    all.findIndex((tab) => tab.getAttribute("aria-selected") === "true"),
  );
  const route = plan.routes[at];
  if (!route) throw new Error("No Route is selected");
  await showAllCheckpoints(page);
  const project = await projectorFromPins(page, route);
  const levels = new Set<RiskLevel>();
  for (const { index, point } of await clickableCheckpoints(page, { route, project })) {
    const checkpoint = route.checkpoints[index];
    if (!checkpoint || levels.has(checkpoint.risk_level)) continue;
    levels.add(checkpoint.risk_level);
    await expectColorAt(page, {
      point,
      color: RISK_STYLES[checkpoint.risk_level].color,
      what: `A ${checkpoint.risk_level} Checkpoint at mile ${checkpoint.distance_mi}`,
    });
  }
  expect(levels.size, `Risk levels checked: ${[...levels].join(", ")}`).toBeGreaterThan(1);
}

test.describe("Trip plan reveal on a wide map", () => {
  /** Wide enough for Checkpoint dots to stand clear of each other for the colour checks. */
  test.use({ viewport: { width: 1920, height: 1080 } });

  test(
    "the reveal ends with every Route, the leading Route in blue, Checkpoint colours and the result cards",
    { tag: "@cross-browser" },
    ({ page }) => expectRevealEndState(page),
  );
});

test.describe("Trip plan reveal with motion", () => {
  // The end state only, with the deck.gl transitions running: the drawn Routes swap to the
  // final PathLayers and the restyles ease. No timing is checked.
  test.use({ viewport: { width: 1920, height: 1080 }, reducedMotion: "no-preference" });

  test("the full-motion reveal ends in the same final state", ({ page }) =>
    expectRevealEndState(page));
});
