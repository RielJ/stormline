import { expect, test, type Page } from "@playwright/test";

import type { PlanResponse } from "@/shared/api/types";
import { formatPlannedAt } from "@/shared/lib/local-time";
import { openApp, planWoodridgeDenver, routeDetail, routeSwitcher } from "./support/app";
import { mapSettled, pointOnRouteOnly, projector, type Point } from "./support/map";

/** The E2E basemap's background (BLANK_STYLE), which no Route is drawn in. */
const BACKGROUND = [248, 250, 252] as const;

/** Some pixel within 2 px of `point` is not the basemap: a Route line is drawn there. */
async function drawnAt(page: Page, point: Point): Promise<boolean> {
  const png = await page.screenshot({
    clip: { x: Math.round(point.x) - 2, y: Math.round(point.y) - 2, width: 5, height: 5 },
    animations: "allow",
  });
  return page.evaluate(
    async ({ base64, background }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${base64}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("No 2D canvas");
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, image.width, image.height);
      for (let i = 0; i < data.length; i += 4) {
        const far = [0, 1, 2].some((c) => Math.abs((data[i + c] ?? 0) - (background[c] ?? 0)) > 24);
        if (far) return true;
      }
      return false;
    },
    { base64: png.toString("base64"), background: [...BACKGROUND] },
  );
}

/** Each Route's line is drawn where the camera that fits every Route puts it. */
async function expectFitsEveryRoute(page: Page, plan: PlanResponse): Promise<Map<string, Point>> {
  const project = await projector(page, plan);
  const points = new Map<string, Point>();
  for (const route of plan.routes) {
    const point = pointOnRouteOnly(plan, project, route.id);
    points.set(route.id, point);
    await expect
      .poll(() => drawnAt(page, point), { message: `Route ${route.id} drawn at its fit point` })
      .toBe(true);
  }
  return points;
}

test("Flow 5 step 2: the left card shows the submitted Trip and when it was planned; the right card opens on the leading Route, Recommended, with a comparative reason", async ({
  page,
}) => {
  await openApp(page);
  const plan = await planWoodridgeDenver(page);
  expect(plan.routes.length).toBeGreaterThanOrEqual(2);

  // The left card: the submitted values, read-only, and the time the Trip plan was created.
  const trip = page.getByRole("region", { name: "Trip" });
  const zone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const planned = formatPlannedAt(plan.forecast.planned_at, { weekday: true, timeZone: zone });
  await expect(trip.locator("header")).toContainText(`Planned ${planned}`);
  await expect(trip).toContainText("Woodridge, IL");
  await expect(trip).toContainText("Denver, CO");
  await expect(trip.getByRole("textbox")).toHaveCount(0);

  // The right card: one tab per Route, the leading one selected and marked Recommended.
  const tabs = routeSwitcher(page);
  await expect(tabs).toHaveCount(plan.routes.length);
  await expect(tabs.first()).toHaveAccessibleName(/^Route A, recommended, worst \w/);
  await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
  await expect(tabs.first().getByText("Recommended", { exact: true })).toBeVisible();
  for (let i = 1; i < plan.routes.length; i += 1) {
    await expect(tabs.nth(i)).toHaveAccessibleName(
      new RegExp(`^Route ${String.fromCharCode(65 + i)}, worst \\w`),
    );
    await expect(tabs.nth(i)).toHaveAttribute("aria-selected", "false");
  }

  // Its panel: the reason names the deciding Risk level and the time tradeoff, then the
  // figures, Level miles, the worst Checkpoint and the key nodes.
  const detail = routeDetail(page);
  await expect(detail).toHaveAccessibleName(/^Route A\b/);
  await expect(detail.getByTestId("route-reason")).toHaveText(
    /^Recommended: [\d.,]+ (No Travel|Severe|High) miles, [\d.,]+ fewer than Route B\. Arrives .+\.$/,
  );
  for (const term of ["Distance", "Driving", "Total", "Arrives", "Stops"]) {
    await expect(detail.getByRole("term").filter({ hasText: term })).toHaveCount(1);
  }
  await expect(detail.getByRole("list", { name: "Level miles" }).getByRole("listitem")).toHaveCount(
    6,
  );
  await expect(
    detail.getByRole("button", { name: /Worst checkpoint · mile [\d,]+/ }),
  ).toBeVisible();
  await expect(detail.getByRole("list", { name: "Key nodes" })).toContainText("Depart");

  // The camera fits every Route.
  await expectFitsEveryRoute(page, plan);
});

test("Flow 5 step 4: clicking an alternative selects it without a camera move and explains why it is not the leading Route", async ({
  page,
}) => {
  await openApp(page);
  const plan = await planWoodridgeDenver(page);
  const [, second] = plan.routes;
  if (!second) throw new Error("The plan has one Route");

  const before = await projector(page, plan);
  const points = await expectFitsEveryRoute(page, plan);
  const fixed = plan.routes[0]?.polyline[0];
  if (!fixed) throw new Error("Route A has no line");

  const tabs = routeSwitcher(page);
  await tabs.nth(1).click();
  await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(tabs.first()).toHaveAttribute("aria-selected", "false");

  const detail = routeDetail(page);
  await expect(detail).toHaveAccessibleName(/^Route B, worst\b/);
  await expect(detail.getByTestId("route-reason")).toHaveText(
    /^Not recommended: .+ than Route A\. Arrives .+\.$/,
  );

  // No camera move: the fixed point projects to the same pixel, and every Route's line is
  // still drawn where the fitting camera put it.
  await mapSettled(page);
  const after = await projector(page, plan);
  expect(after(fixed)).toEqual(before(fixed));
  for (const [routeId, point] of points) {
    expect(await drawnAt(page, point), `Route ${routeId} still at its fit point`).toBe(true);
  }
});

test("the Route tabs move with the arrow keys, Home and End, selecting as focus moves", async ({
  page,
}) => {
  await openApp(page);
  const plan = await planWoodridgeDenver(page);
  const tabs = routeSwitcher(page);
  const last = plan.routes.length - 1;

  // One Tab stop: only the selected tab is in the Tab order.
  await expect(tabs.first()).toHaveAttribute("tabindex", "0");
  await expect(tabs.nth(1)).toHaveAttribute("tabindex", "-1");

  await tabs.first().focus();
  await page.keyboard.press("ArrowRight");
  await expect(tabs.nth(1)).toBeFocused();
  await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(routeDetail(page)).toHaveAccessibleName(/^Route B\b/);

  await page.keyboard.press("End");
  await expect(tabs.nth(last)).toBeFocused();
  await expect(tabs.nth(last)).toHaveAttribute("aria-selected", "true");

  // ArrowRight wraps from the last tab to the first; ArrowLeft wraps back.
  await page.keyboard.press("ArrowRight");
  await expect(tabs.first()).toBeFocused();
  await expect(routeDetail(page)).toHaveAccessibleName(/^Route A\b/);
  await page.keyboard.press("ArrowLeft");
  await expect(tabs.nth(last)).toBeFocused();
  await page.keyboard.press("Home");
  await expect(tabs.first()).toBeFocused();
  await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
});

test("View full journey expands the complete node list inside the card and collapses it", async ({
  page,
}) => {
  await openApp(page);
  await planWoodridgeDenver(page);
  const detail = routeDetail(page);
  const toggle = detail.getByRole("button", { name: "View full journey" });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  const keyNodes = detail.getByRole("list", { name: "Key nodes" }).getByRole("listitem");
  const important = await keyNodes.count();
  expect(important).toBeGreaterThanOrEqual(2);

  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  const journey = detail.getByRole("list", { name: "Full journey" });
  await expect(journey).toBeVisible();
  // Every key node, Rest stops included, numbered in time order from 1.
  const rows = journey.getByRole("listitem");
  expect(await rows.count()).toBeGreaterThan(important);
  await expect(journey).toContainText(/off-duty|break/);
  await expect(rows.first()).toContainText("Depart");
  await expect(rows.last()).toContainText("Arrive");

  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(journey).toHaveCount(0);
  await expect(keyNodes).toHaveCount(important);
});
