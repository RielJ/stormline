import { expect, test, type Page } from "@playwright/test";

import { INITIAL_VIEW } from "@/shared/map/map-style";

import { BLANK_STYLE, openApp } from "./support/app";

/**
 * The blank style plus one basemap place label. It is drawn as a wide circle (no glyphs to
 * fetch) on the layer id the app reads labels from, so a click on open map lands on it.
 */
const LABEL_STYLE = {
  ...BLANK_STYLE,
  sources: {
    places: {
      type: "geojson",
      data: {
        type: "Feature",
        properties: { name: "Salina", class: "city" },
        geometry: { type: "Point", coordinates: [INITIAL_VIEW.longitude, INITIAL_VIEW.latitude] },
      },
    },
  },
  layers: [
    ...BLANK_STYLE.layers,
    {
      id: "label_city",
      type: "circle",
      source: "places",
      paint: { "circle-radius": 400, "circle-opacity": 0 },
    },
  ],
};

const SALINA = { label: "Salina, KS", lat: 38.840527, lon: -97.6107704, country: "US" };

/** A click on open map, clear of the Trip card. */
async function clickLabel(page: Page) {
  const box = await page.locator(".maplibregl-canvas").boundingBox();
  if (!box) throw new Error("map canvas not found");
  await page.mouse.click(box.x + box.width * 0.6, box.y + box.height * 0.45);
}

test("a city label opens a card, and only choosing a field looks the place up", async ({
  page,
}) => {
  const asked: string[] = [];
  let fail = true;
  await page.route("**/api/geocode/reverse?*", (route) => {
    asked.push(route.request().url());
    if (fail) {
      fail = false;
      return route.fulfill({ status: 503, json: { code: "unavailable", message: "down" } });
    }
    return route.fulfill({ json: SALINA });
  });
  await openApp(page, { style: LABEL_STYLE });

  const card = page.getByTestId("place-label-card");
  // The label layer renders a moment after the style loads; a click before then finds none.
  await expect(async () => {
    await clickLabel(page);
    await expect(card).toBeVisible({ timeout: 500 });
  }).toPass();
  await expect(card.getByRole("heading")).toHaveText("Salina");
  // The Trip has no origin yet, so that is the main action and has focus.
  await expect(card.getByRole("button", { name: "Set as origin" })).toBeFocused();
  // Browsing labels is free.
  expect(asked).toHaveLength(0);

  // Esc closes without a lookup; clicking the label again reopens it.
  await page.keyboard.press("Escape");
  await expect(card).toBeHidden();
  await clickLabel(page);
  await expect(card).toBeVisible();
  expect(asked).toHaveLength(0);

  // A failed lookup stays in the card with a retry.
  await card.getByRole("button", { name: "Set as origin" }).click();
  await expect(card.getByRole("alert")).toHaveText(/Location lookup is unavailable/);
  await card.getByRole("button", { name: "Try again as origin" }).click();

  await expect(card).toBeHidden();
  await expect(page.locator('[data-trip-field="origin"]')).toHaveText(/Salina, KS/);
  expect(asked).toHaveLength(2);
  // The label's own point (tile-quantized by MapLibre), not where the click landed.
  const lat = Number(new URL(asked[0] ?? "").searchParams.get("lat"));
  expect(lat).toBeCloseTo(INITIAL_VIEW.latitude, 1);

  // With the origin set, the card leads with the destination.
  await clickLabel(page);
  await expect(card.getByRole("button", { name: "Set as destination" })).toBeFocused();
});

test("place labels do nothing while choosing on map", async ({ page }) => {
  await page.route("**/api/geocode/reverse?*", (route) => route.fulfill({ json: SALINA }));
  await openApp(page, { style: LABEL_STYLE });

  await page.locator('[data-trip-field="origin"]').click();
  await page.getByRole("option", { name: "Choose on map" }).click();
  await clickLabel(page);

  await expect(page.locator('[data-trip-field="origin"]')).toHaveText(/Salina, KS/);
  await expect(page.getByTestId("place-label-card")).toHaveCount(0);
});
