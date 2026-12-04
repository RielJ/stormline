import { expect, test } from "@playwright/test";

import type { PlanRequest } from "@/shared/api/types";

import { openApp } from "./support/app";

test("an origin with no destination offers a short, a medium and a long haul, and one plans the Trip", async ({
  page,
}) => {
  await page.route("**/api/geocode/reverse?*", (route) =>
    route.fulfill({
      json: { label: "Woodridge, IL", lat: 41.747, lon: -88.0503, country: "US" },
    }),
  );
  await openApp(page);

  const trip = page.getByRole("region", { name: "Trip" });
  const suggestions = trip.getByRole("region", { name: "Suggested destinations" });
  await expect(suggestions).toHaveCount(0);

  // Set the origin from the map.
  await page.locator('[data-trip-field="origin"]').click();
  await page.getByRole("option", { name: "Choose on map" }).click();
  const box = await page.locator(".maplibregl-canvas").boundingBox();
  if (!box) throw new Error("map canvas not found");
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.45);
  await expect(page.locator('[data-trip-field="origin"]')).toHaveText(/Woodridge, IL/);

  const buttons = suggestions.getByRole("button");
  await expect(buttons).toHaveCount(3);
  await expect(buttons.nth(0)).toHaveText(/St\. Louis, MO\s*Short · about 290 mi/);
  await expect(buttons.nth(1)).toHaveText(/Buffalo, NY\s*Medium · about 570 mi/);
  await expect(buttons.nth(2)).toHaveText(/Houston, TX\s*Long · about 1,110 mi/);

  // With a load weight in, choosing a hub plans the Trip to it.
  const loadWeight = page.getByLabel("Load weight", { exact: true });
  await loadWeight.fill("30,000");
  await loadWeight.press("Enter");
  const planned = page.waitForRequest(
    (r) => r.url().endsWith("/api/plan") && r.method() === "POST",
  );
  await buttons.nth(2).click();
  const body = (await planned).postDataJSON() as PlanRequest;
  expect(body.origin.label).toBe("Woodridge, IL");
  expect(body.destination.label).toBe("Houston, TX");

  await expect(page.locator('[data-trip-field="destination"]')).toHaveText(/Houston, TX/);
  await expect(suggestions).toHaveCount(0);
});
