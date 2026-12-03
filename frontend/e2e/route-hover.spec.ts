import { expect, test } from "@playwright/test";

import { keyNodes } from "@/features/routes/key-nodes";
import { openApp, planWoodridgeDenver } from "./support/app";
import { leaveMap, pointOnRouteOnly, projector } from "./support/map";

test("hovering the Recommended route on the map shows its summary card and key-node pins; leaving hides them", async ({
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
  await expect(page.getByTestId("key-node-pin")).toHaveCount(0);

  // Back on the line, then off the map altogether (onto the Trip card).
  await expect(async () => {
    await page.mouse.move(point.x + 60, point.y + 60);
    await page.mouse.move(point.x, point.y);
    await expect(card).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  await leaveMap(page);
  await expect(card).toBeHidden();
  await expect(page.getByTestId("key-node-pin")).toHaveCount(0);
});
