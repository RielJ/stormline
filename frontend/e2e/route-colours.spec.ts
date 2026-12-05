import { expect, test } from "@playwright/test";

import { RISK_STYLES } from "@/features/risk/risk-style";
import type { RiskLevel } from "@/shared/api/types";
import { openApp, planWoodridgeDenver, showRoute } from "./support/app";
import { expectColorAt, pointOnRouteOnly, projector } from "./support/map";
import {
  clickableCheckpoints,
  focusRouteButton,
  projectorFromPins,
  showAllCheckpoints,
  showAllChip,
} from "./support/routes";

/**
 * A full-HD window. The overview frames the Routes between the Trip and Route decision
 * cards (v6 IDLE_PAD), which at 1280 px leaves about 500 px.
 */
test.use({ viewport: { width: 1920, height: 1080 } });

/** route-layer.ts draws the selected Route in this blue. */
const SELECTED_BLUE = [37, 99, 235];

test("E2E 1: the Woodridge → Denver preset draws the Recommended route in blue, and Show all Checkpoints draws the selected Route's Checkpoints in their Risk colours", async ({
  page,
}) => {
  await openApp(page);
  const plan = await planWoodridgeDenver(page);

  // The Recommended route stands out in blue.
  const [first] = plan.routes;
  expect(first?.id).toBe(plan.recommendation.route_id);
  const overview = await projector(page, plan);
  await expectColorAt(page, {
    // Clear of the key-node pins (about 20 px across) as well as the Checkpoints.
    point: pointOnRouteOnly(plan, overview, plan.recommendation.route_id, 14),
    color: SELECTED_BLUE,
    what: "The Recommended route's line",
  });
  // Ordinary Checkpoints are hidden at first: the chip is off.
  await expect(showAllChip(page)).not.toHaveAttribute("aria-pressed", "true");

  // Each Route's Checkpoints, once that Route is selected and the chip is on, are drawn in
  // their Risk level's colour, one of each level that shows clear of the others.
  const levels = new Set<RiskLevel>();
  for (const route of plan.routes) {
    await showRoute(page, plan, route.id);
    await focusRouteButton(page).click();
    await showAllCheckpoints(page);
    const project = await projectorFromPins(page, route);
    for (const { index, point } of await clickableCheckpoints(page, { route, project })) {
      const checkpoint = route.checkpoints[index];
      if (!checkpoint || levels.has(checkpoint.risk_level)) continue;
      levels.add(checkpoint.risk_level);
      await expectColorAt(page, {
        point,
        color: RISK_STYLES[checkpoint.risk_level].color,
        what: `A ${checkpoint.risk_level} Checkpoint at mile ${checkpoint.distance_mi} on Route ${route.id}`,
      });
    }
  }
  expect([...levels].toSorted()).toEqual(["high", "low", "moderate", "no_travel", "severe"]);
});
