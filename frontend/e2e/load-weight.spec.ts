import { expect, test } from "@playwright/test";

import { RISK_STYLES } from "@/features/risk/risk-style";
import type { PlanResponse } from "@/shared/api/types";
import {
  levelMilesRow,
  openApp,
  planWoodridgeDenver,
  setLoadWeight,
  showRoute,
} from "./support/app";
import { expectColorAt, hoverCheckpoint, leaveMap, projector } from "./support/map";

/** The I-80 Route (r0) crosses western Nebraska's steady 38 mph Wind in the weather fixture. */
const I80 = "r0";

/** A Level miles row's text, e.g. miles("Severe", "125.0"). */
function miles(label: string, mi: string): RegExp {
  return new RegExp(`^${label}\\s*${mi.replaceAll(".", "\\.")} mi$`);
}

function i80(plan: PlanResponse) {
  const route = plan.routes.find((r) => r.id === I80);
  if (!route) throw new Error("The plan has no I-80 Route");
  return route;
}

test("E2E 3: raising the Load weight from 25,000 to 45,000 lb turns a 38 mph Checkpoint from High to Severe", async ({
  page,
}) => {
  await openApp(page);
  await planWoodridgeDenver(page);
  const light = await setLoadWeight(page, 25_000);

  // A Checkpoint with 35–44 mph Wind: High at 25,000 lb.
  const route = i80(light);
  const windy = route.checkpoints.find(
    (cp) => cp.wind_mph !== null && cp.wind_mph >= 35 && cp.wind_mph < 45,
  );
  if (!windy) throw new Error("No 35–44 mph Checkpoint on the I-80 Route");
  expect(windy.risk_level).toBe("high");

  const point = (await projector(page, light))(windy.position);
  await expectColorAt(page, {
    point,
    color: RISK_STYLES.high.color,
    what: "The 38 mph Checkpoint",
  });
  let tooltip = await hoverCheckpoint(page, { point, routeId: I80, checkpoint: windy });
  await expect(tooltip).toContainText("38 mph");
  await expect(tooltip.getByRole("row", { name: /^Wind/ })).toContainText("High");
  await expect(tooltip).not.toContainText("Load rule");

  // The I-80 Route's detail in the Recommendation card; the selection follows its id.
  const card = await showRoute(page, light, I80);
  await expect(levelMilesRow(card, "High")).toHaveText(miles("High", "100.0"));
  await expect(levelMilesRow(card, "Severe")).toHaveText(miles("Severe", "125.0"));
  await expect(levelMilesRow(card, "No Travel")).toHaveText(miles("No Travel", "0.0"));
  await expect(card).toContainText("Average risk 0.68 of 4");
  await leaveMap(page);

  // The same Trip at 45,000 lb: the Load rule raises that Wind to Severe.
  const heavy = await setLoadWeight(page, 45_000);
  const sameCheckpoint = i80(heavy).checkpoints.find((cp) => cp.distance_mi === windy.distance_mi);
  if (!sameCheckpoint) throw new Error("The 38 mph Checkpoint is gone at 45,000 lb");
  expect(sameCheckpoint.risk_level).toBe("severe");

  // The same three Routes, so the map keeps its frame and the Checkpoint its point.
  await expectColorAt(page, {
    point,
    color: RISK_STYLES.severe.color,
    what: "The 38 mph Checkpoint",
  });
  tooltip = await hoverCheckpoint(page, { point, routeId: I80, checkpoint: sameCheckpoint });
  await expect(tooltip).toContainText("38 mph");
  await expect(tooltip.getByRole("row", { name: /^Wind/ })).toContainText("Severe");
  await expect(tooltip).toContainText(
    "Load rule: Wind 35–45 mph with a load over 40,000 lb raises Wind to Severe.",
  );

  // The Route summaries follow: High miles become Severe, Severe miles become No Travel.
  await expect(levelMilesRow(card, "High")).toHaveText(miles("High", "0.0"));
  await expect(levelMilesRow(card, "Severe")).toHaveText(miles("Severe", "100.0"));
  await expect(levelMilesRow(card, "No Travel")).toHaveText(miles("No Travel", "125.0"));
  await expect(card).toContainText("Average risk 0.91 of 4");
  // The I-80 Route now has the most No Travel miles, so it ranks last.
  await expect(card).toHaveAccessibleName(/^Route C\b/);
});
