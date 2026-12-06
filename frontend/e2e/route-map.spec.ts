import { expect, test, type Page } from "@playwright/test";

import { RISK_STYLES } from "@/features/risk/risk-style";
import { keyNodes } from "@/features/routes/key-nodes";
import type { PlanResponse, PlanRoute } from "@/shared/api/types";
import { openWoodridgeDenver, routeDetail, routeSwitcher } from "./support/app";
import { expectColorAt, leaveMap, pointOnRouteOnly, projector } from "./support/map";
import {
  checkpointCard,
  clearMapArea,
  clickableCheckpoints,
  focusRouteButton,
  keyNodePins,
  milepost,
  openCheckpointAt,
  projectorFromPins,
  showAllCheckpoints,
} from "./support/routes";

const letterOf = (plan: PlanResponse, routeId: string) =>
  String.fromCharCode(65 + plan.routes.findIndex((r) => r.id === routeId));

function alternative(plan: PlanResponse): PlanRoute {
  const route = plan.routes.find((r) => r.id !== plan.recommendation.route_id);
  if (!route) throw new Error("The plan has one Route");
  return route;
}

function selected(plan: PlanResponse): PlanRoute {
  const route = plan.routes.find((r) => r.id === plan.recommendation.route_id);
  if (!route) throw new Error("The plan has no Recommended route");
  return route;
}

/** The dock's lane track for `routeId`. */
function laneTrack(page: Page, routeId: string) {
  return page.getByTestId("route-dock").locator(`[role="img"][data-route="${routeId}"]`);
}

test("Flow 5 step 3: hovering an alternative line, tab and lane highlights it and shows its summary while the right card keeps its content and size", async ({
  page,
}) => {
  const plan = await openWoodridgeDenver(page);
  const alt = alternative(plan);
  const letter = letterOf(plan, alt.id);
  const card = page.getByTestId("route-hover-card");
  const right = page.getByTestId("planned-right");
  const detail = routeDetail(page);
  const altPins = keyNodePins(page, alt.id);
  const altTab = routeSwitcher(page).nth(plan.routes.indexOf(alt));

  const project = await projector(page, plan);
  const text = await detail.textContent();
  const box = await right.boundingBox();
  expect(text).toBeTruthy();
  expect(box).not.toBeNull();
  // Only the selected Route's key nodes show at first.
  await expect(altPins).toHaveCount(0);

  const expectPreview = async () => {
    await expect(card).toHaveAccessibleName(`Route ${letter} summary`);
    // The hovered Route stands out with its key nodes for the moment.
    await expect(altPins).toHaveCount(keyNodes(alt).length);
    // The right card keeps its content and size, and the alternative is not selected.
    await expect(detail).toHaveText(text ?? "");
    expect(await right.boundingBox()).toEqual(box);
    await expect(altTab).toHaveAttribute("aria-selected", "false");
  };
  const expectGone = async () => {
    await expect(card).toBeHidden();
    await expect(altPins).toHaveCount(0);
  };

  // The alternative's line on the map.
  const point = pointOnRouteOnly(plan, project, alt.id);
  await expect(async () => {
    await page.mouse.move(point.x + 60, point.y + 60);
    await page.mouse.move(point.x, point.y);
    await expect(card).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  await expectPreview();
  await leaveMap(page);
  await expectGone();

  // Its tab: the summary opens beside the Route decision card, never over it.
  await altTab.hover();
  await expect(card).toBeVisible();
  await expectPreview();
  const decision = await page
    .getByRole("complementary", { name: "Recommended route" })
    .boundingBox();
  const summary = await card.boundingBox();
  if (!decision || !summary) throw new Error("The Route decision card or the summary is gone");
  expect(summary.x + summary.width).toBeLessThanOrEqual(decision.x);
  await leaveMap(page);
  await expectGone();

  // Its lane in the dock.
  await laneTrack(page, alt.id).hover();
  await expect(card).toBeVisible();
  await expectPreview();
  await leaveMap(page);
  await expectGone();
});

test("Flow 5 step 5: zooming in until Show all Checkpoints appears, enabling it, opening a Checkpoint and stepping with Previous and Next", async ({
  page,
}) => {
  const plan = await openWoodridgeDenver(page);
  const route = selected(plan);
  const count = route.checkpoints.length;

  await showAllCheckpoints(page);
  const project = await projectorFromPins(page, route);
  // A Checkpoint with neighbours on both sides, so Previous and Next both step.
  const target = (await clickableCheckpoints(page, { route, project })).find(
    ({ index }) => index > 0 && index < count - 1,
  );
  if (!target) throw new Error("No Checkpoint stands clear on screen");
  const card = await openCheckpointAt(page, { route, ...target });
  const position = card.getByText(/^Checkpoint \d+ of \d+$/);
  const expectAt = async (index: number) => {
    const checkpoint = route.checkpoints[index];
    if (!checkpoint) throw new Error(`No Checkpoint ${index}`);
    await expect(position).toHaveText(`Checkpoint ${index + 1} of ${count}`);
    await expect(card).toHaveAccessibleName(
      new RegExp(`^Checkpoint · ${milepost(checkpoint.distance_mi)} ·`),
    );
  };
  await expectAt(target.index);
  for (const term of ["ETA", "Covers"]) await expect(card).toContainText(term);

  await card.getByRole("button", { name: "Next" }).click();
  await expectAt(target.index + 1);
  await card.getByRole("button", { name: "Previous" }).click();
  await card.getByRole("button", { name: "Previous" }).click();
  await expectAt(target.index - 1);

  await card.getByRole("button", { name: "Close checkpoint card" }).click();
  await expect(card).toBeHidden();
});

test("Focus Route fits the camera to the selected Route", async ({ page }) => {
  const plan = await openWoodridgeDenver(page);
  const alt = alternative(plan);
  await routeSwitcher(page).nth(plan.routes.indexOf(alt)).click();
  await focusRouteButton(page).click();

  const project = await projectorFromPins(page, alt);
  const area = await clearMapArea(page);
  const points = alt.polyline.map(project);
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const [left, right, top, bottom] = [
    Math.min(...xs),
    Math.max(...xs),
    Math.min(...ys),
    Math.max(...ys),
  ];
  // Every point is inside the area the layout leaves clear…
  expect(left).toBeGreaterThanOrEqual(area.left - 3);
  expect(right).toBeLessThanOrEqual(area.right + 3);
  expect(top).toBeGreaterThanOrEqual(area.top - 3);
  expect(bottom).toBeLessThanOrEqual(area.bottom + 3);
  // …and the Route fills it along one axis.
  const fill = Math.max(
    (right - left) / (area.right - area.left),
    (bottom - top) / (area.bottom - area.top),
  );
  expect(fill).toBeGreaterThan(0.95);
});

test("clicking an alternative Route line selects it without moving the camera", async ({
  page,
}) => {
  const plan = await openWoodridgeDenver(page);
  const alt = alternative(plan);
  const altTab = routeSwitcher(page).nth(plan.routes.indexOf(alt));

  const before = await projector(page, plan);
  const point = pointOnRouteOnly(plan, before, alt.id);
  await expect(async () => {
    await page.mouse.move(point.x + 60, point.y + 60);
    await page.mouse.click(point.x, point.y);
    await expect(altTab).toHaveAttribute("aria-selected", "true", { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });

  // The camera did not move: the projector from the overview still places the now selected
  // Route's key nodes where they are drawn.
  const after = await projectorFromPins(page, alt);
  for (const node of keyNodes(alt)) {
    const was = before(node.position);
    const is = after(node.position);
    expect(Math.abs(was.x - is.x)).toBeLessThan(2);
    expect(Math.abs(was.y - is.y)).toBeLessThan(2);
  }
});

test("an Unknown Checkpoint shows as Unknown, never Low, on the map and in its card", async ({
  page,
}) => {
  const sent: { plan?: PlanResponse } = {};
  await page.route("**/api/plan", async (route) => {
    const response = await route.fetch();
    const plan: PlanResponse = await response.json();
    const unknown: PlanResponse = {
      ...plan,
      routes: plan.routes.map((r) => ({
        ...r,
        checkpoints: r.checkpoints.map((cp) => ({
          ...cp,
          risk_level: "unknown" as const,
          levels: null,
          wind_mph: null,
          rain_in: null,
          snow_in: null,
          gust_mph: null,
          deciding_condition: null,
          load_rule: null,
        })),
      })),
    };
    sent.plan = unknown;
    await route.fulfill({ response, json: unknown });
  });
  await openWoodridgeDenver(page);
  const plan = sent.plan;
  if (!plan) throw new Error("The all-Unknown Trip plan was not sent");

  // Flow 6 step 2: the fastest Route leads, labelled as such; nothing is "Recommended".
  const right = page.getByRole("complementary", { name: "Recommended route" });
  await expect(right).toContainText("Fastest route · weather unavailable");
  await expect(right.getByRole("heading", { name: /^Take Route/ })).toHaveCount(0);
  await expect(right.getByText("Recommended", { exact: true })).toHaveCount(0);

  const route = plan.routes[0];
  if (!route) throw new Error("The plan has no Route");
  await routeSwitcher(page).first().click();

  await showAllCheckpoints(page);
  const project = await projectorFromPins(page, route);
  const [target] = await clickableCheckpoints(page, { route, project });
  if (!target) throw new Error("No Checkpoint stands clear on screen");
  expect(RISK_STYLES.unknown.color).not.toEqual(RISK_STYLES.low.color);
  await expectColorAt(page, {
    point: target.point,
    color: RISK_STYLES.unknown.color,
    what: "The Unknown Checkpoint",
  });

  const card = await openCheckpointAt(page, { route, ...target });
  await expect(card).toContainText("Unknown");
  await expect(card).not.toContainText("Low");
  await expect(checkpointCard(page)).toContainText("No forecast covers this ETA");
});
