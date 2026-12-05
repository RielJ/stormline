import { expect, test } from "@playwright/test";

import { openApp } from "./support/app";

/**
 * One of six flows tagged @cross-browser, the only tests the firefox and webkit projects run
 * (playwright.config.ts greps the tag; `pnpm test:e2e:cross` runs them). This one proves
 * both browsers launch the app and draw the map.
 */
test("the app opens and shows the map canvas", { tag: "@cross-browser" }, async ({ page }) => {
  await openApp(page);
  await expect(page.locator("canvas.maplibregl-canvas")).toBeVisible();
});
