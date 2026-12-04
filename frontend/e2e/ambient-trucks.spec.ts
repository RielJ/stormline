import { expect, test } from "@playwright/test";

import { openApp, planWoodridgeDenver } from "./support/app";

const trucks = (page: import("@playwright/test").Page) =>
  page.locator(".maplibregl-map[data-ambient-trucks=on]");

test("trucks drive the empty map, leave once a Trip is planned, and return on Reset", async ({
  page,
}) => {
  await openApp(page);
  await expect(trucks(page)).toHaveCount(1);

  await planWoodridgeDenver(page);
  await expect(trucks(page)).toHaveCount(0);

  await page.getByRole("region", { name: "Trip" }).getByRole("button", { name: "Reset" }).click();
  await expect(trucks(page)).toHaveCount(1);
});

test("no trucks when the system asks for reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openApp(page);
  await expect(page.locator(".maplibregl-canvas")).toBeVisible();
  // Give the style time to load, when the trucks would otherwise start.
  await page.waitForTimeout(1000);
  await expect(trucks(page)).toHaveCount(0);
});
