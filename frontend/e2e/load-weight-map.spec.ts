import { expect, test } from "@playwright/test";

import { RISK_STYLES } from "@/features/risk/risk-style";
import type { PlanResponse } from "@/shared/api/types";
import {
  openApp,
  planWoodridgeDenver,
  routeSwitcher,
  setLoadWeight,
  showRoute,
} from "./support/app";
import { expectColorAt, hoverCheckpoint, leaveMap } from "./support/map";
import { projectorFromPins, showAllCheckpoints } from "./support/routes";

/** The I-80 Route (r0) crosses western Nebraska's steady 38 mph Wind in the weather fixture. */
const I80 = "r0";

/** The I-80 Route's card letter in `plan` ("A" for the first Route). */
function i80Letter(plan: PlanResponse): string {
  return String.fromCharCode(65 + plan.routes.findIndex((r) => r.id === I80));
}

function i80(plan: PlanResponse) {
  const route = plan.routes.find((r) => r.id === I80);
  if (!route) throw new Error("The plan has no I-80 Route");
  return route;
}

test("E2E 3: raising the Load weight from 25,000 to 45,000 lb turns a 38 mph Checkpoint from High to Severe on the map", async ({
  page,
}) => {
  await openApp(page);
  await planWoodridgeDenver(page);
  const light = await setLoadWeight(page, 25_000);
  // Ordinary Checkpoints show only on the selected Route, once Show all Checkpoints is on.
  await showRoute(page, light, I80);
  await showAllCheckpoints(page);

  // A Checkpoint with 35–44 mph Wind: High at 25,000 lb.
  const route = i80(light);
  const windy = route.checkpoints.find(
    (cp) => cp.wind_mph !== null && cp.wind_mph >= 35 && cp.wind_mph < 45,
  );
  if (!windy) throw new Error("No 35–44 mph Checkpoint on the I-80 Route");
  expect(windy.risk_level).toBe("high");

  let point = (await projectorFromPins(page, route))(windy.position);
  await expectColorAt(page, {
    point,
    color: RISK_STYLES.high.color,
    what: "The 38 mph Checkpoint",
  });
  let tooltip = await hoverCheckpoint(page, {
    point,
    routeLetter: i80Letter(light),
    checkpoint: windy,
  });
  await expect(tooltip).toContainText("38 mph");
  await expect(tooltip.getByRole("row", { name: /^Wind/ })).toContainText("High");
  await expect(tooltip).not.toContainText("Load rule");
  await leaveMap(page);

  // The same Trip at 45,000 lb: the Load rule raises that Wind to Severe.
  const heavy = await setLoadWeight(page, 45_000);
  const sameCheckpoint = i80(heavy).checkpoints.find((cp) => cp.distance_mi === windy.distance_mi);
  if (!sameCheckpoint) throw new Error("The 38 mph Checkpoint is gone at 45,000 lb");
  expect(sameCheckpoint.risk_level).toBe("severe");

  // A new Trip plan hides ordinary Checkpoints again and the map frames the Routes again;
  // the selection keeps the I-80 Route.
  await expect(
    routeSwitcher(page).nth(heavy.routes.findIndex((r) => r.id === I80)),
  ).toHaveAttribute("aria-selected", "true");
  await showAllCheckpoints(page);
  point = (await projectorFromPins(page, i80(heavy)))(sameCheckpoint.position);
  await expectColorAt(page, {
    point,
    color: RISK_STYLES.severe.color,
    what: "The 38 mph Checkpoint",
  });
  tooltip = await hoverCheckpoint(page, {
    point,
    routeLetter: i80Letter(heavy),
    checkpoint: sameCheckpoint,
  });
  await expect(tooltip).toContainText("38 mph");
  await expect(tooltip.getByRole("row", { name: /^Wind/ })).toContainText("Severe");
  await expect(tooltip).toContainText(
    "Load rule: Wind 35–45 mph with a load over 40,000 lb raises Wind to Severe.",
  );
});
