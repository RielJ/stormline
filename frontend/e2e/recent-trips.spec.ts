import { expect, test } from "@playwright/test";

import { nextPlan, openApp, planWoodridgeDenver, routeSwitcher } from "./support/app";

test("a planned Trip comes back from Recent trips after a reset and a reload", async ({ page }) => {
  await openApp(page);
  const empty = page.getByTestId("no-trip-yet");
  // A first visit has no history, so the section is absent.
  await expect(empty.getByRole("heading", { name: "Recent trips" })).toHaveCount(0);

  await planWoodridgeDenver(page);
  await expect(routeSwitcher(page)).toHaveCount(3);
  await page.getByRole("region", { name: "Trip" }).getByRole("button", { name: "Reset" }).click();

  // Kept in localStorage: still there after a reload of the bare page.
  await page.reload();
  const recent = empty.getByRole("region", { name: "Recent trips" });
  const entry = recent.getByRole("button", { name: /Woodridge, IL → Denver, CO/ });
  await expect(entry).toBeVisible();
  await expect(entry).toContainText("42,000 lb");

  const replanned = nextPlan(
    page,
    (r) => r.origin.label === "Woodridge, IL" && r.destination.label === "Denver, CO",
  );
  await entry.click();
  const plan = await replanned;
  expect(plan.routes).toHaveLength(3);
  await expect(routeSwitcher(page)).toHaveCount(3);
  expect(new URL(page.url()).searchParams.get("load")).toBe("42000");
});

test("Clear empties Recent trips", async ({ page }) => {
  await openApp(page);
  await planWoodridgeDenver(page);
  await page.getByRole("region", { name: "Trip" }).getByRole("button", { name: "Reset" }).click();

  const recent = page.getByRole("region", { name: "Recent trips" });
  await expect(recent).toBeVisible();
  await recent.getByRole("button", { name: "Clear" }).click();
  await expect(recent).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("region", { name: "Recent trips" })).toHaveCount(0);
});

test("after planning, the Trip card's Recent trips button switches to an earlier Trip", async ({
  page,
}) => {
  await openApp(page);
  const trip = page.getByRole("region", { name: "Trip" });
  await planWoodridgeDenver(page);
  await trip.getByRole("button", { name: "Reset" }).click();
  const minneapolis = nextPlan(page, (r) => r.destination.label === "Minneapolis, MN");
  await page
    .getByRole("region", { name: "Demo presets" })
    .getByRole("button", { name: /Chicago, IL → Minneapolis, MN/ })
    .click();
  await minneapolis;

  await trip.getByRole("button", { name: "Recent trips" }).click();
  const popover = page.locator("[data-slot=popover-content]");
  const list = popover.getByRole("region", { name: "Recent trips" });
  // Newest first.
  await expect(list.getByRole("listitem").first()).toContainText("Minneapolis");
  // Its plan is still cached from a moment ago, so no new request goes out.
  await list.getByRole("button", { name: /Woodridge, IL → Denver, CO/ }).click();
  await expect(popover).toHaveCount(0);
  await expect(trip.getByRole("combobox", { name: "Destination" })).toHaveText(/Denver, CO/);
  await expect(routeSwitcher(page)).toHaveCount(3);
  await expect.poll(() => new URL(page.url()).searchParams.get("to")).toBe("Denver, CO");
});
