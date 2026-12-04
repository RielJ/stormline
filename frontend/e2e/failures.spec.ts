import { expect, test } from "@playwright/test";

import { nextPlan, openApp, planWoodridgeDenver, setLoadWeight } from "./support/app";

/** The Recommendation card, shown once a Trip plan has arrived. */
function recommendation(page: import("@playwright/test").Page) {
  return page.getByRole("complementary", { name: "Recommended route" });
}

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

  // "Change origin" opens the Origin picker.
  await error.getByRole("button", { name: "Change origin" }).click();
  await expect(page.getByPlaceholder("City or address in the US or Canada")).toBeFocused();
  await page.keyboard.press("Escape");

  // The form stays editable: a new Load weight plans again, and the error clears.
  await page.unroute("**/api/plan");
  const plan = await setLoadWeight(page, 30_000);
  expect(plan.routes.length).toBeGreaterThan(0);
  await expect(error).toHaveCount(0);
  await expect(recommendation(page).getByRole("heading", { name: /^Take Route/ })).toBeVisible();
});

test("Seam 3: a routing service failure offers Try again, which plans the Trip", async ({
  page,
}) => {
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
  await page.getByRole("button", { name: /Woodridge, IL → Denver, CO/ }).click();

  const error = page.getByTestId("plan-error");
  await expect(error).toContainText("The routing service did not answer");

  fail = false;
  const plan = nextPlan(page);
  await error.getByRole("button", { name: "Try again" }).click();
  await plan;
  await expect(error).toHaveCount(0);
  await expect(recommendation(page).getByRole("heading", { name: /^Take Route/ })).toBeVisible();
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

  const dock = page.getByRole("region", { name: "Route timeline" });
  await expect(dock).toContainText("Heatmap unavailable", { timeout: 15_000 });
  // The Routes stay usable: the switcher still shows another Route.
  await recommendation(page)
    .getByRole("button", { name: /^Route B\b/ })
    .click();
  await expect(page.getByRole("button", { name: "Drive Route B" })).toBeEnabled();

  failHeatmap = false;
  const heatmap = page.waitForResponse((r) => r.url().includes("/api/heatmap/") && r.ok());
  await dock.getByRole("button", { name: "Retry" }).click();
  await heatmap;
  await expect(dock).not.toContainText("Heatmap unavailable");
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

  await page.getByRole("combobox", { name: "Destination" }).click();
  await page.getByPlaceholder("City or address in the US or Canada").fill("Denv");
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
  await openApp(page);

  const waking = page.getByRole("status").filter({ hasText: "Waking the server…" });
  await expect(waking).toBeVisible();
  // Two failures, retried 3 s apart.
  await expect(waking).toBeHidden({ timeout: 12_000 });
  expect(failures).toBe(0);
  const plan = nextPlan(page);
  await page.getByRole("button", { name: /Woodridge, IL → Denver, CO/ }).click();
  await plan;
  await expect(recommendation(page).getByRole("heading", { name: /^Take Route/ })).toBeVisible();
});
