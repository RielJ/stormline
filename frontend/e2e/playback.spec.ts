import { expect, test, type Locator } from "@playwright/test";

import { restSpans } from "@/features/playback/truck-at";
import { openApp, planWoodridgeDenver } from "./support/app";
import {
  dock,
  dockToggle,
  driveButton,
  exitPlayback,
  frames,
  hourThumb,
  laneButtons,
  playbackPill,
  recommendedRoute,
  recordRequests,
  restNote,
  scrubTo,
  sessionButton,
  shownHour,
  sideCards,
  speedRadio,
  truckCard,
  viewRadio,
} from "./support/playback";
import { forecastPill } from "./support/forecast-source";
import { cameraState, mapSettled } from "./support/map";
import { projectorFromPins } from "./support/routes";

/**
 * The side cards finish hiding when their slide's `visibility` step lands, which needs a
 * rendered frame; under software WebGL on a loaded machine frames take seconds.
 */
const SLIDE_DONE = { timeout: 15_000 };

test.describe("Flow 5", () => {
  test("Flow 5 step 7 collapse the left card to its pill and the dock to its control bar, then restore both", async ({
    page,
  }) => {
    await openApp(page);
    const plan = await planWoodridgeDenver(page);
    const { left } = sideCards(page);
    await expect(laneButtons(page)).toHaveCount(plan.routes.length);

    await left.getByRole("button", { name: "Collapse the Trip card" }).click();
    const pill = left.getByRole("button", { name: /Expand the Trip card/ });
    await expect(pill).toBeVisible();

    // The dock starts expanded and collapses to its control bar: the controls stay.
    await expect(dockToggle(page, "expanded")).toHaveAttribute("aria-expanded", "true");
    await dockToggle(page, "expanded").click();
    await expect(dockToggle(page, "collapsed")).toHaveAttribute("aria-expanded", "false");
    await expect(laneButtons(page).first()).toBeHidden();
    await expect(hourThumb(page)).toBeHidden();
    await expect(driveButton(page, plan, recommendedRoute(plan))).toBeVisible();
    await expect(dock(page).getByRole("button", { name: "Play all" })).toBeVisible();
    await expect(speedRadio(page, "1×")).toBeVisible();

    await pill.click();
    await expect(left.getByRole("button", { name: "Collapse the Trip card" })).toBeVisible();
    await dockToggle(page, "collapsed").click();
    await expect(dockToggle(page, "expanded")).toHaveAttribute("aria-expanded", "true");
    await expect(laneButtons(page)).toHaveCount(plan.routes.length);
    for (const lane of await laneButtons(page).all()) await expect(lane).toBeVisible();
    await expect(hourThumb(page)).toBeVisible();
  });

  test("Flow 5 step 7 the map credits, zoom buttons and Forecast pill follow the dock down and up as it collapses, and the camera holds still", async ({
    page,
  }) => {
    await openApp(page);
    const plan = await planWoodridgeDenver(page);
    await expect(laneButtons(page)).toHaveCount(plan.routes.length);
    await mapSettled(page);

    // The zoom buttons' container (it holds zoom-in and zoom-out and their 10 px margin).
    const zoomIn = page.locator(".maplibregl-ctrl-bottom-right");
    const credits = page.locator(".maplibregl-ctrl-attrib");
    await expect(page.locator(".maplibregl-ctrl-zoom-in")).toBeVisible();
    const pill = forecastPill(page);
    const top = async (locator: Locator) => (await locator.boundingBox())!.y;
    const bottom = async (locator: Locator) => {
      const box = (await locator.boundingBox())!;
      return box.y + box.height;
    };
    // The dock's top edge, and the overlays' bottom edges, which sit just above it.
    const gaps = async () => ({
      zoom: (await top(dock(page))) - (await bottom(zoomIn)),
      credits: (await top(dock(page))) - (await bottom(credits)),
    });

    const camera = await cameraState(page);
    const expandedPill = await top(pill);
    const expandedGaps = await gaps();
    expect(expandedGaps.zoom).toBeGreaterThanOrEqual(0);
    expect(expandedGaps.zoom).toBeLessThanOrEqual(8);
    expect(expandedGaps.credits).toBeGreaterThanOrEqual(0);
    expect(expandedGaps.credits).toBeLessThanOrEqual(8);

    // 300 ms slide; the reach drops by 220 - 50 = 170 px.
    await dockToggle(page, "expanded").click();
    await expect(dockToggle(page, "collapsed")).toHaveAttribute("aria-expanded", "false");
    await expect.poll(async () => (await top(pill)) - expandedPill).toBeCloseTo(170, -1);
    await expect.poll(async () => (await gaps()).zoom).toBeGreaterThanOrEqual(0);
    const collapsedGaps = await gaps();
    expect(collapsedGaps.zoom).toBeLessThanOrEqual(8);
    expect(collapsedGaps.credits).toBeGreaterThanOrEqual(0);
    expect(collapsedGaps.credits).toBeLessThanOrEqual(8);
    expect(await cameraState(page)).toBe(camera);

    await dockToggle(page, "collapsed").click();
    await expect(dockToggle(page, "expanded")).toHaveAttribute("aria-expanded", "true");
    await expect.poll(async () => Math.abs((await top(pill)) - expandedPill)).toBeLessThan(2);
    await expect.poll(async () => (await gaps()).zoom).toBeLessThanOrEqual(8);
    await expect.poll(async () => (await gaps()).zoom).toBeGreaterThanOrEqual(0);
    expect((await gaps()).credits).toBeLessThanOrEqual(8);
    expect(await cameraState(page)).toBe(camera);
  });

  test("Flow 5 step 8 Drive Route in Chase at 2×, switch to Route view, the Truck card shows the next event; Exit and Play all", async ({
    page,
  }) => {
    await openApp(page);
    const plan = await planWoodridgeDenver(page);
    const route = recommendedRoute(plan);
    const { left, right } = sideCards(page);

    await expect(viewRadio(page, "Chase")).toHaveAttribute("aria-checked", "true");
    await speedRadio(page, "2×").click();
    await expect(speedRadio(page, "2×")).toHaveAttribute("aria-checked", "true");

    await driveButton(page, plan, route).click();
    await expect(playbackPill(page)).toContainText(/Driving Route [A-Z]/);
    await expect(left).toBeHidden(SLIDE_DONE);
    await expect(right).toBeHidden(SLIDE_DONE);
    // The dock controls stay visible during playback.
    await expect(sessionButton(page, "Pause")).toBeVisible();

    const card = truckCard(page);
    await expect(card).toBeVisible();
    await expect(card).toContainText(/Hour \d+\.\d · mile/);
    await expect(card.getByTestId("truck-card-next")).toContainText(/Next:/);
    await expect(card.getByTestId("truck-card-next")).toContainText(/ETA /);

    await viewRadio(page, "Route view").click();
    await expect(viewRadio(page, "Route view")).toHaveAttribute("aria-checked", "true");
    await expect(card).toBeVisible();
    await expect(card.getByTestId("truck-card-next")).toContainText(/Next:/);
    await expect(left).toBeHidden();
    await expect(right).toBeHidden();

    await exitPlayback(page);
    await expect(card).toHaveCount(0);
    await expect(left).toBeVisible();
    await expect(right).toBeVisible();

    await dock(page).getByRole("button", { name: "Play all" }).click();
    await expect(playbackPill(page)).toContainText(`Playing all ${plan.routes.length} routes`);
    await expect(page.getByTestId("live-tag")).toHaveCount(plan.routes.length);
    // Play all keeps its north-up overview: no camera view to choose, and no Truck card.
    await expect(viewRadio(page, "Chase")).toBeDisabled();
    await expect(truckCard(page)).toHaveCount(0);
    // The speed carries over.
    await expect(speedRadio(page, "2×")).toHaveAttribute("aria-checked", "true");
    await exitPlayback(page);
  });
});

test("Flow 6 step 8 Drive Route, then Exit: the side cards and the pre-playback view return", async ({
  page,
}) => {
  await openApp(page);
  const plan = await planWoodridgeDenver(page);
  const route = recommendedRoute(plan);
  const { left, right } = sideCards(page);
  const [origin] = route.polyline;
  const destination = route.polyline.at(-1);
  if (!origin || !destination) throw new Error("The Route has no polyline");

  const before = await projectorFromPins(page, route);
  await driveButton(page, plan, route).click();
  await expect(playbackPill(page)).toBeVisible();
  await expect(left).toBeHidden(SLIDE_DONE);
  await expect(truckCard(page)).toBeVisible();

  await exitPlayback(page);
  await expect(left).toBeVisible();
  await expect(right).toBeVisible();
  const after = await projectorFromPins(page, route);
  for (const position of [origin, destination]) {
    const a = before(position);
    const b = after(position);
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(3);
  }
});

test("speed: 0.5×, 1× and 2× change while playing, with arrow keys too", async ({ page }) => {
  await openApp(page);
  const plan = await planWoodridgeDenver(page);
  await expect(speedRadio(page, "1×")).toHaveAttribute("aria-checked", "true");
  await driveButton(page, plan, recommendedRoute(plan)).click();
  await expect(sessionButton(page, "Pause")).toBeVisible();

  await speedRadio(page, "0.5×").click();
  await expect(speedRadio(page, "0.5×")).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("ArrowRight");
  await expect(speedRadio(page, "1×")).toHaveAttribute("aria-checked", "true");
  await expect(speedRadio(page, "1×")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(speedRadio(page, "2×")).toHaveAttribute("aria-checked", "true");
  // Changing speed keeps the playback running.
  await expect(sessionButton(page, "Pause")).toBeVisible();
  await exitPlayback(page);
});

test("Pause holds the hour, Resume continues, and Replay starts over from the end", async ({
  page,
}) => {
  await openApp(page);
  const plan = await planWoodridgeDenver(page);
  const route = recommendedRoute(plan);
  await speedRadio(page, "2×").click();
  await driveButton(page, plan, route).click();
  await expect.poll(() => shownHour(page), { timeout: 15_000 }).toBeGreaterThan(0);

  await sessionButton(page, "Pause").click();
  await expect(sessionButton(page, "Resume")).toHaveAttribute("aria-pressed", "true");
  const held = await shownHour(page);
  await frames(page, 60);
  expect(await shownHour(page)).toBe(held);
  await expect(truckCard(page)).toBeVisible();

  await sessionButton(page, "Resume").click();
  await expect(sessionButton(page, "Pause")).toBeVisible();
  await expect.poll(() => shownHour(page), { timeout: 15_000 }).toBeGreaterThan(held);

  // It stops on its last hour and offers Replay, which starts again from hour 0.
  await expect(sessionButton(page, "Replay")).toBeVisible({ timeout: 60_000 });
  const end = await shownHour(page);
  await sessionButton(page, "Replay").click();
  await expect(sessionButton(page, "Pause")).toBeVisible();
  await expect.poll(() => shownHour(page)).toBeLessThan(end);
  await exitPlayback(page);
});

test("playback fast-forwards through an Hours of Service rest", async ({ page }) => {
  await openApp(page);
  const plan = await planWoodridgeDenver(page);
  const route = recommendedRoute(plan);
  const rest = restSpans(route).find((span) => span.kind === "off_duty" && span.endH < 47);
  if (!rest) throw new Error("The Recommended Route has no off-duty period within 48 h");

  await driveButton(page, plan, route).click();
  await expect(sessionButton(page, "Pause")).toBeVisible();
  // A scrub pauses the playback just before the off-duty period; Resume plays into it slowly.
  await scrubTo(page, Math.max(0, Math.floor(rest.startH) - 1));
  await expect(sessionButton(page, "Resume")).toBeVisible();
  await speedRadio(page, "0.5×").click();
  await sessionButton(page, "Resume").click();

  await expect(restNote(page)).toHaveText("Fast-forwarding off-duty rest", { timeout: 15_000 });
  await expect(truckCard(page)).toContainText("Parked");
  await expect(restNote(page)).toHaveCount(0, { timeout: 15_000 });
  expect(await shownHour(page)).toBeGreaterThanOrEqual(Math.floor(rest.endH));
  await exitPlayback(page);
});

test("scrubbing the lanes moves the forecast hour and makes no request", async ({ page }) => {
  await openApp(page);
  const plan = await planWoodridgeDenver(page);
  await expect(dock(page).getByRole("status", { name: "Loading Heatmap" })).toHaveCount(0, {
    timeout: 15_000,
  });
  await expect(hourThumb(page)).toHaveAttribute("aria-valuenow", "0");
  const lane = dock(page).locator(`[role="img"][data-route="${plan.routes[0]?.id}"]`);
  const box = await lane.boundingBox();
  if (!box) throw new Error("The lane is not on the page");

  const requests = recordRequests(page);
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + 2, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, y, { steps: 6 });
  await page.mouse.up();
  await expect(hourThumb(page)).toHaveAttribute("aria-valuenow", /^(23|24|25)$/);
  expect(requests.stop()).toEqual([]);
});

test("the Risk zones toggle hides and shows the Heatmap without a request", async ({ page }) => {
  await openApp(page);
  await planWoodridgeDenver(page);
  const toggle = dock(page).getByRole("button", { name: "Risk zones" });
  await expect(toggle).toHaveAttribute("aria-pressed", "true", { timeout: 15_000 });
  await expect(dock(page).getByRole("list", { name: "Risk level key" })).toBeVisible();

  const requests = recordRequests(page);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  expect(requests.stop()).toEqual([]);
});

test("a lane click selects its Route; Drive follows the selection", async ({ page }) => {
  await openApp(page);
  const plan = await planWoodridgeDenver(page);
  const other = plan.routes.find((r) => r.id !== plan.recommendation.route_id);
  if (!other) throw new Error("The plan has one Route");
  const index = plan.routes.indexOf(other);
  await laneButtons(page).nth(index).click();
  await expect(laneButtons(page).nth(index)).toHaveAttribute("aria-pressed", "true");
  await expect(driveButton(page, plan, other)).toBeVisible();
});
