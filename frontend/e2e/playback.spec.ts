import { expect, test, type Locator, type Page } from "@playwright/test";

import { restSpans } from "@/features/playback/truck-at";
import { routeLabel } from "@/features/routes/route-format";
import type { HeatmapResponse, PlanResponse } from "@/shared/api/types";
import { openApp, openWoodridgeDenver, planWoodridgeDenver } from "./support/app";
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
import {
  cameraState,
  mapSettled,
  pixelsAround,
  projector,
  type Point,
  type Rgb,
} from "./support/map";

/**
 * The side cards finish hiding when their slide's `visibility` step lands, which needs a
 * rendered frame; under software WebGL on a loaded machine frames take seconds.
 */
const SLIDE_DONE = { timeout: 15_000 };

test.describe("Flow 5", () => {
  test("Flow 5 step 7 collapse the left card to its pill and the dock to its control bar, then restore both", async ({
    page,
  }) => {
    const plan = await openWoodridgeDenver(page);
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
    const plan = await openWoodridgeDenver(page);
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
    // The dock's top edge and the zoom corner's bottom edge, just above it. The credits' (i)
    // and the Forecast pill end level with the zoom-out button.
    const zoomOut = page.locator(".maplibregl-ctrl-zoom-out");
    const gaps = async () => ({
      zoom: (await top(dock(page))) - (await bottom(zoomIn)),
      credits: Math.abs((await bottom(credits)) - (await bottom(zoomOut))),
      pill: Math.abs((await bottom(pill)) - (await bottom(zoomOut))),
    });

    const camera = await cameraState(page);
    const expandedPill = await top(pill);
    const expandedGaps = await gaps();
    expect(expandedGaps.zoom).toBeGreaterThanOrEqual(0);
    expect(expandedGaps.zoom).toBeLessThanOrEqual(8);
    expect(expandedGaps.credits).toBeLessThanOrEqual(1);
    expect(expandedGaps.pill).toBeLessThanOrEqual(1);

    // 300 ms slide; the reach drops by 220 - 50 = 170 px.
    await dockToggle(page, "expanded").click();
    await expect(dockToggle(page, "collapsed")).toHaveAttribute("aria-expanded", "false");
    await expect.poll(async () => (await top(pill)) - expandedPill).toBeCloseTo(170, -1);
    await expect.poll(async () => (await gaps()).zoom).toBeGreaterThanOrEqual(0);
    const collapsedGaps = await gaps();
    expect(collapsedGaps.zoom).toBeLessThanOrEqual(8);
    expect(collapsedGaps.credits).toBeLessThanOrEqual(1);
    expect(collapsedGaps.pill).toBeLessThanOrEqual(1);
    expect(await cameraState(page)).toBe(camera);

    await dockToggle(page, "collapsed").click();
    await expect(dockToggle(page, "expanded")).toHaveAttribute("aria-expanded", "true");
    await expect.poll(async () => Math.abs((await top(pill)) - expandedPill)).toBeLessThan(2);
    await expect.poll(async () => (await gaps()).zoom).toBeLessThanOrEqual(8);
    await expect.poll(async () => (await gaps()).zoom).toBeGreaterThanOrEqual(0);
    expect((await gaps()).credits).toBeLessThanOrEqual(1);
    expect(await cameraState(page)).toBe(camera);
  });

  test("Flow 5 step 8 Drive Route in Chase at 2×, switch to Route view, the Truck card shows the next event; Exit and Play all", async ({
    page,
  }) => {
    const plan = await openWoodridgeDenver(page);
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

    // The speed changes while playing, by click and with arrow keys, and back to 2×.
    await speedRadio(page, "0.5×").click();
    await expect(speedRadio(page, "0.5×")).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("ArrowRight");
    await expect(speedRadio(page, "1×")).toHaveAttribute("aria-checked", "true");
    await expect(speedRadio(page, "1×")).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(speedRadio(page, "2×")).toHaveAttribute("aria-checked", "true");
    // Changing speed keeps the playback running.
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
    await expect(left).toBeHidden(SLIDE_DONE);
    await expect(right).toBeHidden(SLIDE_DONE);
    await expect(page.getByTestId("live-tag")).toHaveCount(plan.routes.length);
    // Play all keeps its north-up overview: no camera view to choose, and no Truck card.
    await expect(viewRadio(page, "Chase")).toBeDisabled();
    await expect(truckCard(page)).toHaveCount(0);
    // The speed carries over.
    await expect(speedRadio(page, "2×")).toHaveAttribute("aria-checked", "true");
    await exitPlayback(page);
    await expect(left).toBeVisible();
    await expect(right).toBeVisible();
  });
});

test("Pause holds the hour, Resume continues, and Replay starts over from the end", async ({
  page,
}) => {
  const plan = await openWoodridgeDenver(page);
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
  const plan = await openWoodridgeDenver(page);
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

/** openApp's blank map background, #f8fafc. */
const MAP_BACKGROUND: Rgb = [248, 250, 252];

/** True when every pixel around `point` is the bare map background. */
async function bareMapAt(page: Page, point: Point): Promise<boolean> {
  return (await pixelsAround(page, point)).every((pixel) =>
    pixel.every((value, i) => Math.abs(value - MAP_BACKGROUND[i]!) <= 6),
  );
}

/**
 * The centre of the hour-0 Heatmap cell with the highest Risk (so the most opaque zone)
 * that lies clear of every Route vertex by `clearancePx` and inside the Routes' frame, so
 * only the Heatmap draws there.
 */
function riskyCell(
  heatmap: HeatmapResponse,
  plan: PlanResponse,
  project: (position: [number, number]) => Point,
  clearancePx = 16,
): Point {
  const taken = plan.routes.flatMap((route) => route.polyline.map(project));
  const xs = taken.map((p) => p.x);
  const ys = taken.map((p) => p.y);
  const inFrame = ({ x, y }: Point) =>
    x > Math.min(...xs) && x < Math.max(...xs) && y > Math.min(...ys) && y < Math.max(...ys);
  const clear = (point: Point) =>
    taken.every((p) => Math.hypot(p.x - point.x, p.y - point.y) >= clearancePx);
  const ranked = heatmap.cells
    .map((cell, i) => ({ risk: heatmap.risk[0]?.[i] ?? -1, point: project([cell.lon, cell.lat]) }))
    .filter(({ risk, point }) => risk >= 0 && inFrame(point) && clear(point))
    .sort((a, b) => b.risk - a.risk);
  const [best] = ranked;
  if (!best) throw new Error("No hour-0 Heatmap cell lies clear of the Routes");
  return best.point;
}

test("the Risk zones toggle hides and shows the Heatmap without a request", async ({ page }) => {
  await openApp(page);
  const heatmapResponse = page.waitForResponse((response) =>
    /\/api\/heatmap\/[^/]+$/.test(new URL(response.url()).pathname),
  );
  const plan = await planWoodridgeDenver(page);
  const heatmap: HeatmapResponse = await (await heatmapResponse).json();
  const toggle = dock(page).getByRole("button", { name: "Risk zones" });
  await expect(toggle).toHaveAttribute("aria-pressed", "true", { timeout: 15_000 });
  await expect(dock(page).getByRole("list", { name: "Risk level key" })).toBeVisible();

  const cell = riskyCell(heatmap, plan, await projector(page, plan));
  const zoneShown = { message: "the Heatmap zone drawn over the map", timeout: 15_000 };
  await expect.poll(() => bareMapAt(page, cell), zoneShown).toBe(false);

  const requests = recordRequests(page);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect
    .poll(() => bareMapAt(page, cell), { message: "the bare map", timeout: 15_000 })
    .toBe(true);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => bareMapAt(page, cell), zoneShown).toBe(false);
  expect(requests.stop()).toEqual([]);
});

test("a lane click selects its Route; Drive follows the selection", async ({ page }) => {
  const plan = await openWoodridgeDenver(page);
  const other = plan.routes.find((r) => r.id !== plan.recommendation.route_id);
  if (!other) throw new Error("The plan has one Route");
  const index = plan.routes.indexOf(other);
  await laneButtons(page).nth(index).click();
  await expect(laneButtons(page).nth(index)).toHaveAttribute("aria-pressed", "true");
  await expect(driveButton(page, plan, other)).toBeVisible();

  // Drive plays the selected Route; Esc ends it and the selection survives the session.
  await driveButton(page, plan, other).click();
  await expect(playbackPill(page)).toContainText(`Driving ${routeLabel(index)}`);
  await page.keyboard.press("Escape");
  await expect(playbackPill(page)).toHaveCount(0, { timeout: 15_000 });
  await expect(driveButton(page, plan, other)).toBeVisible();
});
