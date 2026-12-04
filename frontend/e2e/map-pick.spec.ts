import { expect, test, type Page } from "@playwright/test";

import { openApp } from "./support/app";

/** A click on open map, clear of the Trip pill and the Recommendation card. */
async function clickMap(page: Page) {
  const box = await page.locator(".maplibregl-canvas").boundingBox();
  if (!box) throw new Error("map canvas not found");
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.45);
}

async function chooseOnMap(page: Page, field: "origin" | "destination") {
  await page.locator(`[data-trip-field="${field}"]`).click();
  await page.getByRole("option", { name: "Choose on map" }).click();
}

test("Choose on map sets the origin from a map click and brings the Trip card back", async ({
  page,
}) => {
  const asked: string[] = [];
  await page.route("**/api/geocode/reverse?*", (route) => {
    asked.push(route.request().url());
    return route.fulfill({
      json: { label: "Salina, KS", lat: 38.840527, lon: -97.6107704, country: "US" },
    });
  });
  await openApp(page);

  await chooseOnMap(page, "origin");
  const banner = page.getByTestId("map-pick-banner");
  await expect(banner).toContainText("Click the map to set the origin");
  // The card steps aside to its pill, so the map is free to click.
  await expect(page.getByRole("region", { name: "Trip" })).toBeHidden();

  await clickMap(page);

  await expect(banner).toBeHidden();
  const origin = page.locator('[data-trip-field="origin"]');
  await expect(origin).toHaveText(/Salina, KS/);
  await expect(origin).toBeFocused();
  expect(asked).toHaveLength(1);
});

test("Choose on map keeps picking after a point with no road, and Esc cancels", async ({
  page,
}) => {
  await page.route("**/api/geocode/reverse?*", (route) =>
    route.fulfill({
      status: 404,
      json: {
        code: "no_place",
        message: "No road near this point. Pick a spot closer to a town or a highway.",
      },
    }),
  );
  await openApp(page);

  await chooseOnMap(page, "destination");
  await clickMap(page);

  const banner = page.getByTestId("map-pick-banner");
  await expect(banner).toContainText("No road near this point");
  // Nothing was set, and no plan was requested.
  await expect(page.locator('[data-trip-field="destination"]')).toHaveText(/Search a city/);

  await page.keyboard.press("Escape");
  await expect(banner).toBeHidden();
  await expect(page.getByRole("region", { name: "Trip" })).toBeVisible();
});
