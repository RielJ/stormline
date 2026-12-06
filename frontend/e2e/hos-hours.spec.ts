import { expect, test, type Page } from "@playwright/test";

import { editTrip, nextPlan, openWoodridgeDenver, tripEditor } from "./support/app";

/** Enter only commits a value; Re-plan Trip plans it and closes the editor. */
async function replan(page: Page) {
  const editor = tripEditor(page);
  await editor.getByRole("button", { name: "Re-plan Trip", exact: true }).click();
  await expect(editor).toBeHidden();
}

test("hours already driven bring the first Break forward and stay in the link", async ({
  page,
}) => {
  const rested = await openWoodridgeDenver(page);
  const restedBreak = rested.routes[0]?.rest_stops[0];
  expect(restedBreak?.kind).toBe("break");

  let editor = await editTrip(page);
  // Nothing driven yet, so there is no Break to count from.
  await expect(editor.getByLabel("Driven since the last Break")).toBeDisabled();

  const driven = editor.getByLabel("Driven so far this shift");
  let plan = nextPlan(page, (r) => r.hos_driven_h === 7);
  await driven.fill("7");
  await driven.press("Enter");
  await replan(page);
  await plan;

  editor = await editTrip(page);
  const since = editor.getByLabel("Driven since the last Break");
  plan = nextPlan(page, (r) => r.hos_since_break_h === 7);
  await since.fill("7");
  await since.press("Enter");
  // The Hours of Service values say what they mean for the first shift.
  await expect(
    editor.getByText("First Break in 1 h, first Off-duty period in 4 h.", { exact: false }),
  ).toBeVisible();
  await replan(page);
  const tired = await plan;

  const tiredBreak = tired.routes[0]?.rest_stops[0];
  expect(tiredBreak?.kind).toBe("break");
  expect(Date.parse(tiredBreak?.start_utc ?? "")).toBeLessThan(
    Date.parse(restedBreak?.start_utc ?? ""),
  );
  const search = new URL(page.url()).searchParams;
  expect(search.get("driven")).toBe("7");
  expect(search.get("since_break")).toBe("7");
});
