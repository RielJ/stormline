import { expect, test } from "@playwright/test";

import {
  cancelEditor,
  nextPlan,
  openApp,
  planWoodridgeDenver,
  routeDetail,
  routeSwitcher,
  searchPlace,
  setLoadWeight,
  tripEditor,
} from "./support/app";

test("Seam 3: no route says so in plain words, hides the provider text and keeps the form editable", async ({
  page,
}) => {
  await page.route("**/api/plan", (route) =>
    route.fulfill({
      status: 502,
      json: { code: "no_route", message: "MAP_MATCHING_FAILURE: Origin 41.2,-87.9" },
    }),
  );
  await openApp(page);
  await cancelEditor(page);
  await page.getByRole("button", { name: /Woodridge, IL → Denver, CO/ }).click();

  const error = page.getByTestId("plan-error");
  await expect(error).toContainText("No truck route between these places");
  // In view without scrolling the form: it takes the Recommendation card's place.
  await expect(error).toBeInViewport();
  // The provider's text stays behind "Details".
  await expect(error).not.toContainText("MAP_MATCHING_FAILURE");
  await error.getByRole("button", { name: "Details" }).click();
  await expect(error).toContainText("MAP_MATCHING_FAILURE");
  // The empty dock says why it is empty instead of pulsing a skeleton.
  const dock = page.getByRole("region", { name: "Route timeline" });
  await expect(dock).toContainText("this Trip could not be planned");
  await expect(dock).not.toHaveAttribute("aria-busy", "true");

  // Edit Trip is the one way to change a place: no per-place buttons.
  await expect(error.getByRole("button", { name: /^Change/ })).toHaveCount(0);
  // It opens the Trip editor on the submitted Trip, focused on Origin.
  await error.getByRole("button", { name: "Edit Trip" }).click();
  const editor = tripEditor(page);
  await expect(editor).toBeVisible();
  await expect(editor.locator('[data-trip-field="origin"]')).toBeFocused();
  await expect(editor.locator('[data-trip-field="origin"]')).toHaveValue(/Woodridge, IL/);
  await expect(editor.getByRole("button", { name: "Re-plan Trip" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(editor).toBeHidden();

  // The form stays editable: a new Load weight plans again, and the error clears.
  await page.unroute("**/api/plan");
  const plan = await setLoadWeight(page, 30_000);
  expect(plan.routes.length).toBeGreaterThan(0);
  await expect(error).toHaveCount(0);
  await expect(routeDetail(page)).toBeVisible();
});

test("Seam 3: a routing service failure offers Retry, which plans the Trip", async ({ page }) => {
  let fail = true;
  await page.route("**/api/plan", (route) =>
    fail
      ? route.fulfill({
          status: 502,
          json: { code: "routing_failed", message: "TomTom routing failed (HTTP 500)." },
        })
      : route.continue(),
  );
  await openApp(page);
  await cancelEditor(page);
  await page.getByRole("button", { name: /Woodridge, IL → Denver, CO/ }).click();

  const error = page.getByTestId("plan-error");
  await expect(error).toContainText("The routing service did not answer");

  fail = false;
  const plan = nextPlan(page);
  await error.getByRole("button", { name: "Retry" }).click();
  await plan;
  await expect(error).toHaveCount(0);
  await expect(routeDetail(page)).toBeVisible();
});

test("Seam 3: a Heatmap failure keeps the Routes usable and offers a retry", async ({ page }) => {
  let failHeatmap = true;
  await page.route(
    (url) => url.pathname.startsWith("/api/heatmap/"),
    (route) =>
      failHeatmap
        ? route.fulfill({ status: 503, json: { code: "weather_unavailable", message: "No data." } })
        : route.continue(),
  );
  await openApp(page);
  // The Heatmap is requested after the Trip plan, which under load takes several seconds.
  const failed = page.waitForResponse((r) => r.url().includes("/api/heatmap/"));
  await planWoodridgeDenver(page);
  expect((await failed).status()).toBe(503);

  // One compact alert says so and offers Retry Heatmap.
  const alert = page.getByRole("alert").filter({ hasText: "Heatmap" });
  await expect(alert).toBeVisible({ timeout: 15_000 });
  // It sits in the dock header, the region "Route timeline", with the other Heatmap controls.
  await expect(
    page.getByRole("region", { name: "Route timeline" }).getByTestId("heatmap-failure"),
  ).toBeVisible();
  // The Routes stay usable: the switcher still shows another Route.
  await routeSwitcher(page).nth(1).click();
  // Playback stays unavailable until an initial Heatmap frame exists.
  await expect(page.getByRole("button", { name: "Drive Route B" })).toBeDisabled();

  failHeatmap = false;
  const heatmap = page.waitForResponse((r) => r.url().includes("/api/heatmap/") && r.ok());
  await alert.getByRole("button", { name: "Retry Heatmap" }).click();
  await heatmap;
  await expect(alert).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Drive Route B" })).toBeEnabled();
});

test("Seam 3: when location search fails it says so and retries", async ({ page }) => {
  let failSearch = true;
  await page.route("**/api/geocode/suggest**", (route) =>
    failSearch
      ? route.fulfill({ status: 503, json: { code: "geocoding_unavailable", message: "Down." } })
      : route.fulfill({
          json: [{ label: "Denver, CO, USA", lat: 39.7392, lon: -104.9903, country: "US" }],
        }),
  );
  await openApp(page);

  await searchPlace(page, "destination", "Denv");
  const alert = page.getByRole("alert").filter({ hasText: "Location search unavailable" });
  await expect(alert).toBeVisible();

  failSearch = false;
  await alert.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByRole("option", { name: /Denver, CO/ })).toBeVisible();
});

test("Seam 3: the waking-server state shows until GET /api/health answers", async ({ page }) => {
  let failures = 2;
  await page.route(
    (url) => url.pathname === "/api/health",
    (route) => {
      if (failures > 0) {
        failures -= 1;
        return route.fulfill({ status: 503, body: "Service Unavailable" });
      }
      return route.continue();
    },
  );
  await openApp(page, { awake: false });

  const waking = page.getByRole("status").filter({ hasText: "Waking the server…" });
  await expect(waking).toBeVisible();
  // Two failures, retried 3 s apart.
  await expect(waking).toBeHidden({ timeout: 12_000 });
  expect(failures).toBe(0);
  await cancelEditor(page);
  const plan = nextPlan(page);
  await page.getByRole("button", { name: /Woodridge, IL → Denver, CO/ }).click();
  await plan;
  await expect(routeDetail(page)).toBeVisible();
});
