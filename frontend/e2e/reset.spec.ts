import { expect, test } from "@playwright/test";

import { openApp, planWoodridgeDenver, routeSwitcher } from "./support/app";

test("Reset clears a planned Trip back to the empty start", async ({ page }) => {
  await openApp(page);
  const trip = page.getByRole("region", { name: "Trip" });
  // Nothing to reset before both places are set.
  await expect(trip.getByRole("button", { name: "Reset" })).toHaveCount(0);

  await planWoodridgeDenver(page);
  await expect(routeSwitcher(page)).toHaveCount(3);
  expect(new URL(page.url()).search).toContain("from=");

  await trip.getByRole("button", { name: "Reset" }).click();

  await expect(page.getByTestId("no-trip-yet")).toBeVisible();
  await expect(routeSwitcher(page)).toHaveCount(0);
  await expect(page.locator('[data-trip-field="origin"]')).toHaveText(/Search a city or address/);
  await expect(page.getByLabel("Load weight", { exact: true })).toHaveValue("");
  expect(new URL(page.url()).search).toBe("");
  await expect(page.locator('[data-trip-field="origin"]')).toBeFocused();
  await expect(trip.getByRole("button", { name: "Reset" })).toHaveCount(0);
});
