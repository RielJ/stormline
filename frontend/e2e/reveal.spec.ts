import { expect, test, type Page } from "@playwright/test";

import { RISK_STYLES } from "@/features/risk/risk-style";
import type { PlanResponse } from "@/shared/api/types";

import { expectAmbientPockets } from "./support/ambient";
import { openApp, routeSwitcher, tripEditor } from "./support/app";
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
  return page.getByRole("status").filter({ hasText: "Demo Trip · Current forecast" });
}

/** A button by name, also when it is hidden or inert: for "is not shown" checks. */
function anyButton(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true, includeHidden: true });
}

function main(page: Page) {
  return page.locator("main");
}

/**
 * Opens the app past the landing by keyboard: Plan a Trip, then the editor's Map mode. The
 * keyboard, because Playwright WebKit on macOS sends mouse clicks to the wrong place.
 */
async function openEditor(page: Page): Promise<void> {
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
}

/** Cancels the open Trip editor by keyboard. */
async function cancelByKeyboard(page: Page): Promise<void> {
  const editor = tripEditor(page);
  await editor.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(editor).toBeHidden();
}

/** From the open empty editor: Cancel, then the Woodridge → Denver preset, by keyboard. */
async function pressWoodridgeDenver(page: Page): Promise<void> {
  await cancelByKeyboard(page);
  await page.getByRole("button", { name: /Woodridge, IL → Denver, CO/ }).press("Enter");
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
  test("Flow 2 step 13 the Heatmap starts after the Trip plan, the pockets leave, and scrubbing makes no request", async ({
    page,
  }) => {
    const events: string[] = [];
    page.on("response", (r) => {
      if (isPlan(r.url())) events.push("plan response");
    });
    page.on("request", (r) => {
      if (isHeatmap(r.url())) events.push("heatmap request");
    });
    await openEditor(page);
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
  });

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
 * Turns on Show all Checkpoints and checks that each of the selected Route's Checkpoints that
 * stands clear on screen is drawn in its Risk colour. At least one is checked.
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
  const clear = (await clickableCheckpoints(page, { route, project })).slice(0, 6);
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
}

test.describe("Trip plan reveal on a wide map", () => {
  /** Wide enough for Checkpoint dots to stand clear of each other for the colour checks. */
  test.use({ viewport: { width: 1920, height: 1080 } });

  test(
    "the reveal ends with every Route, the leading Route in blue, Checkpoint colours and the result cards",
    { tag: "@cross-browser" },
    ({ page }) => expectRevealEndState(page),
  );

  test("Flow 6 step 1 and step 2 an all-Unknown Trip plan has no Low Checkpoint and leads with the fastest Route", async ({
    page,
  }) => {
    const sent: { plan?: PlanResponse } = {};
    await page.route("**/api/plan", async (route) => {
      const response = await route.fetch();
      const plan: PlanResponse = await response.json();
      const allUnknown: PlanResponse = {
        ...plan,
        routes: plan.routes.map((r) => ({
          ...r,
          checkpoints: r.checkpoints.map((cp) => ({ ...cp, risk_level: "unknown" as const })),
        })),
      };
      sent.plan = allUnknown;
      await route.fulfill({ response, json: allUnknown });
    });
    await openEditor(page);
    await pressWoodridgeDenver(page);
    await expect(main(page)).toHaveAttribute("data-reveal-phase", "done");
    const plan = sent.plan;
    if (!plan) throw new Error("The all-Unknown Trip plan was not sent");

    // Step 2: the fastest Route leads, labelled as such; nothing is "Recommended".
    const right = recommendation(page);
    await expect(right).toContainText("Fastest route · weather unavailable");
    await expect(right.getByRole("heading", { name: /^Take Route/ })).toHaveCount(0);
    await expect(right.getByText("Recommended", { exact: true })).toHaveCount(0);

    // Every Checkpoint is drawn Unknown, never Low.
    expect(RISK_STYLES.unknown.color).not.toEqual(RISK_STYLES.low.color);
    expect(plan.routes.every((r) => r.checkpoints.every((cp) => cp.risk_level === "unknown"))).toBe(
      true,
    );
    await expectSelectedCheckpointColours(page, plan);
  });
});

test.describe("Trip plan reveal with motion", () => {
  // The end state only, with the deck.gl transitions running: the drawn Routes swap to the
  // final PathLayers and the restyles ease. No timing is checked.
  test.use({ viewport: { width: 1920, height: 1080 }, reducedMotion: "no-preference" });

  test("the full-motion reveal ends in the same final state", ({ page }) =>
    expectRevealEndState(page));
});
