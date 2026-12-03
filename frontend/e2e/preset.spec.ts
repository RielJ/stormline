import { expect, test } from "@playwright/test";

import { RISK_STYLES } from "@/features/risk/risk-style";
import type { RiskLevel } from "@/shared/api/types";
import {
  levelMilesRow,
  openApp,
  planWoodridgeDenver,
  routeDetail,
  routeSwitcher,
} from "./support/app";
import { expectColorAt, isolatedCheckpoints, pointOnRouteOnly, projector } from "./support/map";

/**
 * A full-HD window. The overview frames the Routes between the Trip and Recommendation
 * cards (v6 IDLE_PAD), which at 1280 px leaves about 500 px, too little for any Checkpoint
 * dot to stand clear of its neighbours for the colour checks.
 */
test.use({ viewport: { width: 1920, height: 1080 } });

/** route-layer.ts draws the Recommended route in this blue. */
const RECOMMENDED_BLUE = [37, 99, 235];

test("E2E 1: the Woodridge → Denver preset draws 3 Routes, coloured Checkpoints and the Recommended route", async ({
  page,
}) => {
  await openApp(page);
  const plan = await planWoodridgeDenver(page);

  // Three Routes in the Recommendation card's switcher, best first; each shows its Level
  // miles and Average risk.
  const switcher = routeSwitcher(page);
  await expect(switcher).toHaveCount(3);
  const detail = routeDetail(page);
  for (const [index, label] of ["Route A", "Route B", "Route C"].entries()) {
    await switcher.nth(index).click();
    await expect(switcher.nth(index)).toHaveAccessibleName(new RegExp(`^${label}\\b`));
    await expect(detail).toHaveAccessibleName(new RegExp(`^${label}\\b`));
    for (const level of Object.values(RISK_STYLES)) {
      await expect(levelMilesRow(detail, level.label)).toHaveText(new RegExp(`\\d+\\.\\d mi$`));
    }
    await expect(detail).toContainText(/Average risk \d\.\d\d of 4/);
    // Only Route A carries the Recommended badge.
    await expect(detail.getByText("Recommended", { exact: true })).toHaveCount(index === 0 ? 1 : 0);
  }
  await switcher.first().click();

  // Route A is the Recommended route, with the reason naming the Deciding tier.
  const reco = page.getByRole("complementary", { name: "Recommended route" });
  await expect(reco.getByRole("heading", { name: "Take Route A" })).toBeVisible();
  await expect(switcher.first()).toHaveAccessibleName(/^Route A, recommended\b/);
  await expect(reco).toContainText("Route A: 100.0 fewer No Travel miles than Route B");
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
