import { expect, test, type Page } from "@playwright/test";

import { leadingRouteLabel } from "@/features/recommendation/route-label";
import { formatDuration, routeLabel } from "@/features/routes/route-format";

import { openApp, planWoodridgeDenver, routeDetail, routeSwitcher } from "./support/app";
import {
  dock,
  driveButton,
  exitPlayback,
  laneButtons,
  playbackPill,
  recommendedRoute,
  truckCard,
} from "./support/playback";
import { checkpointCard } from "./support/routes";

test.use({ viewport: { width: 390, height: 844 } });

/** The phone results sheet. */
function sheet(page: Page) {
  return page.getByTestId("phone-sheet");
}

/** One of the sheet's height buttons: the handle's alternative for each height. */
function heightButton(page: Page, name: "Peek" | "Half" | "Full") {
  return sheet(page)
    .getByRole("group", { name: "Sheet height" })
    .getByRole("button", { name, exact: true });
}

/** A tab of the sheet: Route or Trip. */
function sheetTab(page: Page, name: "Route" | "Trip") {
  return sheet(page).getByRole("tablist", { name: "Results" }).getByRole("tab", { name });
}

/** How much of the sheet shows above the dock, in px: its height minus the part slid down. */
async function shownHeight(page: Page): Promise<number> {
  return sheet(page).evaluate((el) => {
    const box = el.getBoundingClientRect();
    const clip = el.parentElement?.getBoundingClientRect();
    return clip ? Math.round(clip.bottom - box.top) : 0;
  });
}

test("Flow 5 step 9: the phone sheet's heights, Route and Trip tabs, compact lane and Checkpoint detail @cross-browser", async ({
  page,
}) => {
  await openApp(page);
  const plan = await planWoodridgeDenver(page);
  const leading = leadingRouteLabel(plan);

  // The map stays primary: no floating side cards, one sheet at peek.
  await expect(sheet(page)).toBeVisible();
  await expect(page.getByTestId("planned-left")).toHaveCount(0);
  await expect(page.getByTestId("planned-right")).toHaveCount(0);
  await expect(sheet(page)).toHaveAttribute("data-snap", "peek");
  await expect(heightButton(page, "Peek")).toHaveAttribute("aria-pressed", "true");

  // Peek: the leading Route label, its reason and its total time.
  const peek = sheet(page).getByTestId("sheet-peek");
  await expect(peek).toContainText(`${routeLabel(leading.index)} · ${leading.text}`);
  await expect(peek).toContainText(formatDuration(leading.route.total_time_s));

  // The compact dock shows only the selected Route's lane.
  await expect(dock(page)).toHaveAttribute("data-lanes", "selected");
  await expect(laneButtons(page)).toHaveCount(1);
  await expect(laneButtons(page)).toHaveAccessibleName(
    new RegExp(`^${routeLabel(leading.index)}\\b`),
  );

  // The height buttons: half, then full, each taller; expanding shows every lane.
  const peekPx = await shownHeight(page);
  await heightButton(page, "Half").click();
  await expect(sheet(page)).toHaveAttribute("data-snap", "half");
  await expect(heightButton(page, "Half")).toHaveAttribute("aria-pressed", "true");
  await expect(laneButtons(page)).toHaveCount(plan.routes.length);
  await expect(dock(page)).toHaveAttribute("data-lanes", "all");
  await expect.poll(() => shownHeight(page)).toBeGreaterThan(peekPx);
  const halfPx = await shownHeight(page);
  await heightButton(page, "Full").click();
  await expect(sheet(page)).toHaveAttribute("data-snap", "full");
  await expect.poll(() => shownHeight(page)).toBeGreaterThan(halfPx);

  // The Route tab holds the Route decision card, the Trip tab the read-only Trip card.
  await expect(sheetTab(page, "Route")).toHaveAttribute("aria-selected", "true");
  await expect(routeSwitcher(page)).toHaveCount(plan.routes.length);
  await expect(routeDetail(page)).toBeVisible();
  await sheetTab(page, "Trip").click();
  await expect(sheetTab(page, "Trip")).toHaveAttribute("aria-selected", "true");
  await expect(sheet(page).getByRole("region", { name: "Trip" })).toBeVisible();
  await expect(sheet(page).getByRole("button", { name: "Edit Trip" })).toBeVisible();
  await expect(routeDetail(page)).toBeHidden();
  // Arrow keys move between the tabs.
  await sheetTab(page, "Trip").press("ArrowLeft");
  await expect(sheetTab(page, "Route")).toBeFocused();
  await expect(sheetTab(page, "Route")).toHaveAttribute("aria-selected", "true");
  await expect(routeDetail(page)).toBeVisible();

  // A Checkpoint replaces the sheet's content with its detail and Back to Route; no card
  // floats on the map.
  const worstButton = routeDetail(page).getByRole("button", { name: /Worst checkpoint · mile/ });
  const worstMile = /mile ([\d,]+)/.exec((await worstButton.textContent()) ?? "")?.[1];
  await worstButton.click();
  const detail = sheet(page).getByTestId("checkpoint-detail");
  await expect(detail).toBeVisible();
  await expect(detail).toHaveAccessibleName(new RegExp(`^Checkpoint · mile ${worstMile}\\b`));
  await expect(checkpointCard(page)).toHaveCount(0);
  await expect(sheet(page).getByRole("tablist", { name: "Results" })).toHaveCount(0);
  await detail.getByRole("button", { name: "Back to Route" }).click();
  await expect(detail).toHaveCount(0);
  await expect(routeDetail(page)).toBeVisible();

  // Back to peek: the compact lane again.
  await heightButton(page, "Peek").click();
  await expect(sheet(page)).toHaveAttribute("data-snap", "peek");
  await expect(laneButtons(page)).toHaveCount(1);
});

test("Flow 5 step 9: Drive Route hides the sheet and shows the Truck card in the compact dock", async ({
  page,
}) => {
  await openApp(page);
  const plan = await planWoodridgeDenver(page);
  const route = recommendedRoute(plan);

  await driveButton(page, plan, route).click();
  await expect(playbackPill(page)).toBeVisible();
  await expect(sheet(page)).toBeHidden();
  // The Truck card's content sits in the dock instead of following the Truck.
  const card = truckCard(page);
  await expect(card).toBeVisible();
  await expect(dock(page).getByTestId("truck-card")).toBeVisible();
  await expect(card).toContainText(/mile|mi\b|km/i);
  // Compact controls stay.
  await expect(dock(page).getByRole("group", { name: "Playback" })).toBeVisible();

  await exitPlayback(page);
  await expect(truckCard(page)).toHaveCount(0);
  await expect(sheet(page)).toBeVisible();
  await expect(sheet(page)).toHaveAttribute("data-snap", "peek");
});

test("Seam 2: the results are one bottom sheet that hides during Play all and returns at its height", async ({
  page,
}) => {
  await openApp(page);
  await planWoodridgeDenver(page);
  await expect(sheet(page)).toBeVisible();
  await expect(page.getByRole("region", { name: "Route timeline" })).toBeVisible();

  await heightButton(page, "Full").click();
  await expect(sheet(page)).toHaveAttribute("data-snap", "full");
  await expect(routeDetail(page)).toHaveAccessibleName(/^Route A\b/);

  await page.getByRole("button", { name: "Play all" }).click();
  await expect(playbackPill(page)).toBeVisible();
  await expect(sheet(page)).toBeHidden();

  await exitPlayback(page);
  await expect(sheet(page)).toBeVisible();
  await expect(sheet(page)).toHaveAttribute("data-snap", "full");
});

test("the sheet's handle drags it up and a slow release settles on a height", async ({ page }) => {
  await openApp(page);
  const plan = await planWoodridgeDenver(page);
  await expect(sheet(page)).toHaveAttribute("data-snap", "peek");
  const handle = sheet(page).getByTestId("sheet-peek");
  const box = await handle.boundingBox();
  if (!box) throw new Error("The sheet's handle has no box");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - 200, { steps: 20 });
  await page.mouse.up();
  await expect(sheet(page)).not.toHaveAttribute("data-snap", "peek");
  await expect(laneButtons(page)).toHaveCount(plan.routes.length);
  // It comes to rest exactly at the height it snapped to.
  const snap = await sheet(page).getAttribute("data-snap");
  const name = snap === "full" ? "Full" : "Half";
  const height = Number(await heightButton(page, name).getAttribute("data-height"));
  await expect.poll(() => shownHeight(page)).toBe(Math.round(height));
});
