import { expect, test } from "@playwright/test";

import { nextPlan, openApp, planWoodridgeDenver } from "./support/app";

test("hours already driven bring the first Break forward and stay in the link", async ({
  page,
}) => {
  await openApp(page);
  const rested = await planWoodridgeDenver(page);
  const restedBreak = rested.routes[0]?.rest_stops[0];
  expect(restedBreak?.kind).toBe("break");

  const since = page.getByLabel("Since last Break");
  // Nothing driven yet, so there is no Break to count from.
  await expect(since).toBeDisabled();

  const driven = page.getByLabel("Driven this shift");
  let plan = nextPlan(page, (r) => r.hos_driven_h === 7);
  await driven.fill("7");
  await driven.press("Enter");
  await plan;

  plan = nextPlan(page, (r) => r.hos_since_break_h === 7);
  await since.fill("7");
  await since.press("Enter");
  const tired = await plan;

  const tiredBreak = tired.routes[0]?.rest_stops[0];
  expect(tiredBreak?.kind).toBe("break");
  expect(Date.parse(tiredBreak?.start_utc ?? "")).toBeLessThan(
    Date.parse(restedBreak?.start_utc ?? ""),
  );
  await expect(
    page.getByText("Break in 1 h, Off-duty period in 4 h.", { exact: false }),
  ).toBeVisible();
  const search = new URL(page.url()).searchParams;
  expect(search.get("driven")).toBe("7");
  expect(search.get("since_break")).toBe("7");
});
