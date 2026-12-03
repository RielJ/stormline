import { expect, test } from "@playwright/test";

import { RISK_STYLES } from "@/features/risk/risk-style";
import type { RiskLevel } from "@/shared/api/types";
import { levelMilesRow, openApp, planWoodridgeDenver, routeCards } from "./support/app";
import { expectColorAt, isolatedCheckpoints, pointOnRouteOnly, projector } from "./support/map";

/** route-layer.ts draws the Recommended route in this blue. */
const RECOMMENDED_BLUE = [37, 99, 235];

test("E2E 1: the Woodridge → Denver preset draws 3 Routes, coloured Checkpoints and the Recommended route", async ({
  page,
}) => {
  await openApp(page);
  const plan = await planWoodridgeDenver(page);

  // Three Route cards, best first, each with its Level miles and Average risk.
  const cards = routeCards(page);
  await expect(cards).toHaveCount(3);
  for (const [index, label] of ["Route A", "Route B", "Route C"].entries()) {
    const card = cards.nth(index);
    await expect(card).toHaveAccessibleName(new RegExp(`^${label}\\b`));
    for (const level of Object.values(RISK_STYLES)) {
      await expect(levelMilesRow(card, level.label)).toHaveText(new RegExp(`\\d+\\.\\d mi$`));
    }
    await expect(card).toContainText(/Average risk \d\.\d\d of 4/);
  }

  // Route A carries the Recommended badge and the reason naming the Deciding tier.
  const recommended = cards.first();
  await expect(recommended.getByText("Recommended", { exact: true })).toBeVisible();
  await expect(recommended).toContainText("Route A: 100.0 fewer No Travel miles than Route B");
  await expect(cards.nth(1).getByText("Recommended", { exact: true })).toHaveCount(0);
  await expect(cards.nth(2).getByText("Recommended", { exact: true })).toHaveCount(0);
  await expect(page.getByText("No safe route at this departure")).toHaveCount(0);

  // Checkpoints are drawn in their Risk level's colour, one of each level the plan has.
  const project = await projector(page, plan);
  const isolated = isolatedCheckpoints(plan, project);
  const levels = new Set<RiskLevel>();
  for (const { checkpoint, point } of isolated) {
    if (levels.has(checkpoint.risk_level)) continue;
    levels.add(checkpoint.risk_level);
    await expectColorAt(page, {
      point,
      color: RISK_STYLES[checkpoint.risk_level].color,
      what: `A ${checkpoint.risk_level} Checkpoint at mile ${checkpoint.distance_mi}`,
    });
  }
  expect([...levels].toSorted()).toEqual(["high", "low", "moderate", "no_travel", "severe"]);

  // The Recommended route stands out in blue.
  const [first] = plan.routes;
  expect(first?.id).toBe(plan.recommendation.route_id);
  await expectColorAt(page, {
    point: pointOnRouteOnly(plan, project, plan.recommendation.route_id),
    color: RECOMMENDED_BLUE,
    what: "The Recommended route's line",
  });
});
