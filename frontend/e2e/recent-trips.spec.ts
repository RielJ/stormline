import { expect, test } from "@playwright/test";

import type { Page } from "@playwright/test";

import {
  cancelEditor,
  editTrip,
  enterPlanner,
  nextPlan,
  openApp,
  placeField,
  planWoodridgeDenver,
  routeSwitcher,
  runWoodridgeDenver,
  tripEditor,
} from "./support/app";

/** Counts the POST /api/plan requests the page sends from now on. */
function countPlanRequests(page: Page): { readonly count: number } {
  const counter = { count: 0 };
  page.on("request", (r) => {
    if (r.url().endsWith("/api/plan") && r.method() === "POST") counter.count += 1;
  });
  return counter;
}

/** Reset opens the empty Trip editor; Cancel closes it to the empty planner. */
async function resetToEmptyPlanner(page: Page) {
  await page.getByRole("region", { name: "Trip" }).getByRole("button", { name: "Reset" }).click();
  await expect(tripEditor(page)).toBeVisible();
  await cancelEditor(page);
}

test("a planned Trip comes back from Recent trips after a reset and a reload", async ({ page }) => {
  await openApp(page);
  await cancelEditor(page);
  const empty = page.getByTestId("no-trip-yet");
  // A first visit has no history, so the section is absent.
  await expect(empty.getByRole("heading", { name: "Recent trips" })).toHaveCount(0);

  await runWoodridgeDenver(page);
  await expect(routeSwitcher(page)).toHaveCount(3);
  await resetToEmptyPlanner(page);

  // Kept in localStorage: still there after a reload of the bare page.
  await page.reload();
  await enterPlanner(page);
  await cancelEditor(page);
  const recent = empty.getByRole("region", { name: "Recent trips" });
  const entry = recent.getByRole("button", { name: /Woodridge, IL → Denver, CO/ });
  await expect(entry).toBeVisible();
  await expect(entry).toContainText("42,000 lb");

  // The entry only fills the Trip; Plan Trip in the editor plans it.
  const requests = countPlanRequests(page);
  await entry.click();
  expect(requests.count).toBe(0);
  const editor = await editTrip(page);
  await expect(placeField(page, "destination")).toHaveValue(/Denver, CO/);
  expect(requests.count).toBe(0);

  const replanned = nextPlan(
    page,
    (r) => r.origin.label === "Woodridge, IL" && r.destination.label === "Denver, CO",
  );
  await editor.getByRole("button", { name: "Plan Trip", exact: true }).click();
  const plan = await replanned;
  expect(requests.count).toBe(1);
  expect(plan.routes).toHaveLength(3);
  await expect(routeSwitcher(page)).toHaveCount(3);
  expect(new URL(page.url()).searchParams.get("load")).toBe("42000");
});

test("Clear empties Recent trips", async ({ page }) => {
  await openApp(page);
  await planWoodridgeDenver(page);
  await resetToEmptyPlanner(page);

  const recent = page.getByRole("region", { name: "Recent trips" });
  await expect(recent).toBeVisible();
  await recent.getByRole("button", { name: "Clear" }).click();
  await expect(recent).toHaveCount(0);
  await page.reload();
  await enterPlanner(page);
  await cancelEditor(page);
  await expect(page.getByRole("region", { name: "Recent trips" })).toHaveCount(0);
});

test("after planning, the editor's Recent trips control fills the draft with an earlier Trip", async ({
  page,
}) => {
  await openApp(page);
  await planWoodridgeDenver(page);
  await resetToEmptyPlanner(page);
  const minneapolis = nextPlan(page, (r) => r.destination.label === "Minneapolis, MN");
  await page
    .getByRole("region", { name: "Demo presets" })
    .getByRole("button", { name: /Chicago, IL → Minneapolis, MN/ })
    .click();
  await minneapolis;

  const editor = await editTrip(page);
  await editor.getByRole("button", { name: "Recent trips" }).click();
  const popover = page.locator("[data-slot=popover-content]");
  const list = popover.getByRole("region", { name: "Recent trips" });
  // Newest first.
  await expect(list.getByRole("listitem").first()).toContainText("Minneapolis");
  // The entry fills the draft with Denver and sends nothing; the URL keeps the committed Trip.
  const requests = countPlanRequests(page);
  await list.getByRole("button", { name: /Woodridge, IL → Denver, CO/ }).click();
  await expect(popover).toHaveCount(0);
  await expect(placeField(page, "destination")).toHaveValue(/Denver, CO/);
  expect(new URL(page.url()).searchParams.get("to")).toBe("Minneapolis, MN");
  expect(requests.count).toBe(0);

  // Re-plan Trip plans it.
  const denver = nextPlan(page, (r) => r.destination.label === "Denver, CO");
  await editor.getByRole("button", { name: "Re-plan Trip", exact: true }).click();
  await denver;
  await expect(editor).toBeHidden();
  await expect(routeSwitcher(page)).toHaveCount(3);
  expect(requests.count).toBe(1);
});
