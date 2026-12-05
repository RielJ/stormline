import { expect, test } from "@playwright/test";

import { keyNodes } from "@/features/routes/key-nodes";
import { openApp, planWoodridgeDenver } from "./support/app";
import { hoverCheckpoint, leaveMap, pointOnRouteOnly, projector } from "./support/map";
import {
  clearMapArea,
  clickableCheckpoints,
  keyNodePins,
  projectorFromPins,
  showAllCheckpoints,
} from "./support/routes";

test("hovering the Recommended route on the map shows its summary card; leaving hides it and keeps its key-node pins", async ({
  page,
}) => {
  await openApp(page);
  const plan = await planWoodridgeDenver(page);
  const index = plan.routes.findIndex((r) => r.id === plan.recommendation.route_id);
  const route = plan.routes[index];
  if (!route) throw new Error("The plan has no Recommended route");
  const letter = String.fromCharCode(65 + index);
  const nodes = keyNodes(route);

  // The map frames the Routes once the plan arrives; wait for the fit before projecting.
  await expect(page.getByRole("main")).toBeVisible();
  const project = await projector(page, plan);
  const point = pointOnRouteOnly(plan, project, route.id);

  const card = page.getByTestId("route-hover-card");
  await expect(async () => {
    // Leave and re-enter, so deck.gl picks again even if the pointer was already there.
    await page.mouse.move(point.x + 60, point.y + 60);
    await page.mouse.move(point.x, point.y);
    await expect(card).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });

  await expect(card).toHaveAccessibleName(`Route ${letter} summary`);
  await expect(card).toContainText(`Route ${letter}`);
  await expect(card).toContainText("Recommended");
  const rows = card.getByRole("list", { name: "Key nodes" }).getByRole("listitem");
  await expect(rows).toHaveCount(Math.min(nodes.length, 10));
  await expect(rows.first()).toContainText("Depart");
  await expect(rows.last()).toContainText("Arrive");
  await expect(rows.last()).toContainText(String(nodes.at(-1)?.n));
  await expect(page.getByTestId("key-node-pin")).toHaveCount(nodes.length);

  // Off the line, still on the map.
  const box = await page.locator("canvas.maplibregl-canvas").boundingBox();
  if (!box) throw new Error("No map canvas");
  await page.mouse.move(box.x + box.width - 150, box.y + 150);
  await expect(card).toBeHidden();
  // The selected Route keeps its key nodes; no other Route's show.
  await expect(page.getByTestId("key-node-pin")).toHaveCount(nodes.length);
  await expect(keyNodePins(page, route.id)).toHaveCount(nodes.length);

  // Back on the line, then off the map altogether (onto the Trip card).
  await expect(async () => {
    await page.mouse.move(point.x + 60, point.y + 60);
    await page.mouse.move(point.x, point.y);
    await expect(card).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  await leaveMap(page);
  await expect(card).toBeHidden();
  // The selected Route keeps its key nodes; no other Route's show.
  await expect(page.getByTestId("key-node-pin")).toHaveCount(nodes.length);
  await expect(keyNodePins(page, route.id)).toHaveCount(nodes.length);
});

test("Checkpoint and Rest stop tooltips close when the pointer leaves the map onto a card", async ({
  page,
}) => {
  await openApp(page);
  const plan = await planWoodridgeDenver(page);
  const index = plan.routes.findIndex((r) => r.id === plan.recommendation.route_id);
  const route = plan.routes[index];
  if (!route) throw new Error("The plan has no Recommended route");
  const letterOf = (i: number) => String.fromCharCode(65 + i);
  const tooltip = page.getByRole("tooltip");

  // A Rest stop pin of another Route (the selected Route's sit under its key-node pins),
  // clear of those pins and inside the map area the cards leave clear.
  const project = await projectorFromPins(page, route);
  const area = await clearMapArea(page);
  const pins = keyNodes(route).map((node) => project(node.position));
  const others = plan.routes.flatMap((r, i) =>
    r.id === route.id
      ? []
      : r.rest_stops.map((restStop) => {
          const at = project(restStop.position);
          // The pin stands on its position; aim at its body.
          return { label: "Route " + letterOf(i), point: { x: at.x, y: at.y - 10 } };
        }),
  );
  const restStop = others.find(
    ({ point }) =>
      point.x > area.left + 30 &&
      point.x < area.right - 30 &&
      point.y > area.top + 30 &&
      point.y < area.bottom - 30 &&
      pins.every((pin) => Math.hypot(pin.x - point.x, pin.y - point.y) > 30),
  );
  if (!restStop) throw new Error("No other Route's Rest stop is clear on the map");
  await expect(async () => {
    // Leave and re-enter, so deck.gl picks again even if the pointer was already there.
    await page.mouse.move(restStop.point.x + 40, restStop.point.y + 40);
    await page.mouse.move(restStop.point.x, restStop.point.y);
    await expect(tooltip).toContainText(restStop.label, { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  await leaveMap(page);
  await expect(tooltip).toBeHidden();

  // A Checkpoint of the selected Route, once Show all Checkpoints shows its dots.
  await showAllCheckpoints(page);
  const shown = await projectorFromPins(page, route);
  const [dot] = await clickableCheckpoints(page, { route, project: shown });
  const checkpoint = dot ? route.checkpoints[dot.index] : undefined;
  if (!dot || !checkpoint) throw new Error("No Checkpoint is clear on the map");
  await hoverCheckpoint(page, { point: dot.point, routeLetter: letterOf(index), checkpoint });
  await leaveMap(page);
  await expect(tooltip).toBeHidden();
});
