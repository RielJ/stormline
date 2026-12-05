import { expect, test, type Page } from "@playwright/test";

import { ambientMap } from "./support/ambient";
import {
  cancelEditor,
  editTrip,
  nextPlan,
  openApp,
  placeField,
  planWoodridgeDenver,
  routeSwitcher,
  searchPlace,
  tripEditor,
  gotoWoodridgeDenver,
} from "./support/app";

const PLACES: Record<string, { label: string; lat: number; lon: number }> = {
  woodr: { label: "Woodridge, IL", lat: 41.747, lon: -88.0503 },
  denv: { label: "Denver, CO", lat: 39.7392, lon: -104.9903 },
};

/**
 * Answers place searches from `PLACES` and lists every search the page sends. The app
 * sends the typed text lowercased.
 */
async function mockPlaceSearch(page: Page): Promise<string[]> {
  const searches: string[] = [];
  await page.route("**/api/geocode/suggest**", (route) => {
    const q = new URL(route.request().url()).searchParams.get("q") ?? "";
    searches.push(q);
    const place = PLACES[q];
    return route.fulfill({ json: place ? [{ ...place, country: "US" }] : [] });
  });
  return searches;
}

/** Lists the planning and place-lookup requests (plan, search, reverse) sent from now on. */
function recordPlanningRequests(page: Page): string[] {
  const urls: string[] = [];
  page.on("request", (r) => {
    const { pathname } = new URL(r.url());
    if (
      pathname === "/api/plan" ||
      pathname === "/api/geocode/suggest" ||
      pathname === "/api/geocode/reverse"
    ) {
      urls.push(`${r.method()} ${pathname}`);
    }
  });
  return urls;
}

/** Searches a place field and chooses the one result. */
async function choosePlace(page: Page, field: "origin" | "destination", typed: string) {
  const place = PLACES[typed.toLowerCase()];
  if (!place) throw new Error(`No place for ${typed}`);
  await searchPlace(page, field, typed);
  await page.getByRole("option", { name: new RegExp(place.label) }).click();
  await expect(placeField(page, field)).toHaveValue(place.label);
}

/** True while keyboard focus is inside the Trip editor. */
function focusInEditor(page: Page): Promise<boolean> {
  return page.evaluate(() => document.activeElement?.closest("[data-trip-editor]") !== null);
}

test("Flow 2 step 2: the Trip editor is centered and the micro-trips stay visible around it", async ({
  page,
}) => {
  await openApp(page);
  const editor = tripEditor(page);
  await expect(editor).toBeVisible();

  const viewport = page.viewportSize();
  const box = await editor.boundingBox();
  if (!viewport || !box) throw new Error("no editor box");
  expect(Math.abs(box.x + box.width / 2 - viewport.width / 2)).toBeLessThan(4);
  expect(Math.abs(box.y + box.height / 2 - viewport.height / 2)).toBeLessThan(4);
  // A card, not a full-screen cover: most of the map stays in view.
  expect(box.width).toBeLessThan(viewport.width / 2);

  await expect(ambientMap(page)).toHaveAttribute("data-ambient-trucks", "on");
  // No opaque backdrop.
  await expect(page.locator("[data-slot=dialog-overlay]")).toHaveCount(0);
});

test("Flow 2 step 3: typing a place sends nothing; Enter sends one search", async ({ page }) => {
  const searches = await mockPlaceSearch(page);
  await openApp(page);
  const origin = placeField(page, "origin");

  await origin.click();
  // The menu leads with Choose on map.
  await expect(page.getByRole("option").first()).toHaveText(/Choose on map/);

  // Two characters are too few to search, even with Enter.
  await origin.pressSequentially("Wo");
  await origin.press("Enter");
  await expect(page.getByText("Type at least 3 characters, then press Enter.")).toBeVisible();

  await origin.pressSequentially("odr");
  await expect(origin).toHaveValue("Woodr");
  await expect(page.getByText("Press Enter to search places.")).toBeVisible();
  expect(searches).toHaveLength(0);

  await origin.press("Enter");
  await expect(page.getByRole("option", { name: /Woodridge, IL/ })).toBeVisible();
  expect(searches).toEqual(["woodr"]);
  // Choose on map stays first, above the results.
  await expect(page.getByRole("option").first()).toHaveText(/Choose on map/);
});

test("Flow 2 step 8: three destination suggestions appear, and choosing one sends no request", async ({
  page,
}) => {
  await mockPlaceSearch(page);
  await openApp(page);
  const editor = tripEditor(page);
  const suggestions = editor.getByRole("region", { name: "Suggested destinations" });
  await expect(suggestions).toHaveCount(0);

  await choosePlace(page, "origin", "Woodr");
  const requests = recordPlanningRequests(page);

  const hubs = suggestions.getByRole("button");
  await expect(hubs).toHaveCount(3);
  await expect(hubs.nth(0)).toContainText("Short");
  await expect(hubs.nth(1)).toContainText("Medium");
  await expect(hubs.nth(2)).toContainText("Long");

  const label = (await hubs.nth(1).textContent())?.match(/^(.+?, [A-Z]{2})/)?.[1];
  if (!label) throw new Error("no hub label");
  await hubs.nth(1).click();
  await expect(placeField(page, "destination")).toHaveValue(label);
  await expect(suggestions).toHaveCount(0);
  // The editor stays open: choosing never plans.
  await expect(editor).toBeVisible();
  expect(requests).toEqual([]);
});

test("Flow 4 step 5: a failed Trip plan is kept in Recent trips as Failed", async ({ page }) => {
  await page.route("**/api/plan", (route) =>
    route.fulfill({
      status: 502,
      json: { code: "routing_failed", message: "TomTom routing failed (HTTP 500)." },
    }),
  );
  await openApp(page);
  const editor = tripEditor(page);
  await editor.getByRole("button", { name: "Recent trips" }).click();
  await expect(page.getByText("No recent trips yet")).toBeVisible();
  await page.keyboard.press("Escape");
  // The popover took that Escape; the editor stays.
  await expect(editor).toBeVisible();
  await gotoWoodridgeDenver(page);
  await expect(page.getByTestId("plan-error")).toBeVisible();

  const again = await editTrip(page);
  await again.getByRole("button", { name: "Recent trips" }).click();
  const entries = page.locator("[data-slot=popover-content]").getByRole("listitem");
  await expect(entries).toHaveCount(1);
  await expect(entries.first()).toContainText("Woodridge, IL → Denver, CO");
  await expect(entries.first().locator("[data-recent-trip-status=failed]")).toHaveText(/Failed/);
});

test("Flow 4 step 6: a successful Trip plan adds one Recent trip, and choosing it plans nothing", async ({
  page,
}) => {
  await openApp(page);
  await planWoodridgeDenver(page);
  await expect(routeSwitcher(page)).toHaveCount(3);

  let editor = await editTrip(page);
  await editor.getByRole("button", { name: "Recent trips" }).click();
  const popover = page.locator("[data-slot=popover-content]");
  const entries = popover.getByRole("listitem");
  await expect(entries).toHaveCount(1);
  await expect(entries.first()).toContainText("Woodridge, IL → Denver, CO");
  await page.keyboard.press("Escape");
  await expect(popover).toHaveCount(0);

  // Planning the same Trip again updates that entry instead of adding one.
  const replanned = nextPlan(page);
  await editor.getByRole("button", { name: "Re-plan Trip", exact: true }).click();
  await replanned;
  await expect(routeSwitcher(page)).toHaveCount(3);

  editor = await editTrip(page);
  await editor.getByLabel("Load weight", { exact: true }).fill("");
  await editor.getByRole("button", { name: "Recent trips" }).click();
  await expect(entries).toHaveCount(1);

  // Choosing it fills the draft and sends nothing; Cancel keeps the Trip plan.
  const requests = recordPlanningRequests(page);
  await entries
    .first()
    .getByRole("button", { name: /^Woodridge, IL → Denver, CO/ })
    .click();
  await expect(popover).toHaveCount(0);
  await expect(editor.getByLabel("Load weight", { exact: true })).toHaveValue("42,000");
  await expect(editor).toBeVisible();
  expect(requests).toEqual([]);
  await cancelEditor(page);
  await expect(routeSwitcher(page)).toHaveCount(3);
});

test("a Trip link with missing or invalid fields opens the editor and names them", async ({
  page,
}) => {
  const requests = recordPlanningRequests(page);
  await openApp(page, {
    path: "/?from=Woodridge%2C+IL&from_at=41.747,-88.0503&to=Denver%2C+CO&load=heavy",
  });
  const editor = tripEditor(page);
  await expect(editor).toBeVisible();
  const alert = editor.getByRole("alert");
  await expect(alert).toContainText("This Trip link needs attention");
  await expect(alert).toContainText("Destination, Departure time, Load weight");
  // It opens Describe mode, and the valid part of the link fills the proposal.
  await expect(
    editor
      .getByRole("group", { name: "Editor mode" })
      .getByRole("button", { name: "Describe", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(placeField(page, "origin")).toHaveValue("Woodridge, IL");
  await expect(placeField(page, "destination")).toHaveValue("");
  await expect(editor.getByRole("button", { name: "Plan this Trip", exact: true })).toBeDisabled();
  expect(requests).toEqual([]);
});

test("swapping places and choosing search results send no planning request", async ({ page }) => {
  const searches = await mockPlaceSearch(page);
  await openApp(page);
  await choosePlace(page, "origin", "Woodr");
  await choosePlace(page, "destination", "Denv");
  expect(searches).toEqual(["woodr", "denv"]);

  const requests = recordPlanningRequests(page);
  await tripEditor(page).getByRole("button", { name: "Swap origin and destination" }).click();
  await expect(placeField(page, "origin")).toHaveValue("Denver, CO");
  await expect(placeField(page, "destination")).toHaveValue("Woodridge, IL");

  // Plan Trip waits for a Load weight.
  const plan = tripEditor(page).getByRole("button", { name: "Plan Trip", exact: true });
  await expect(plan).toBeDisabled();
  const weight = tripEditor(page).getByLabel("Load weight", { exact: true });
  await weight.fill("30,000");
  await weight.press("Enter");
  await expect(plan).toBeEnabled();
  await expect(tripEditor(page)).toBeVisible();
  expect(requests).toEqual([]);
});

test("swapping places before the origin's time zone answers still fills Departure time", async ({
  page,
}) => {
  await mockPlaceSearch(page);
  // Woodridge's time zone answer waits until the swap is done.
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let woodridgeAsked = false;
  await page.route("**/api/geocode/timezone**", async (route) => {
    const lat = new URL(route.request().url()).searchParams.get("lat");
    if (lat === PLACES.woodr?.lat.toFixed(4)) {
      woodridgeAsked = true;
      await held;
    }
    await route.continue();
  });
  await openApp(page);
  await choosePlace(page, "origin", "Woodr");
  await expect.poll(() => woodridgeAsked).toBe(true);
  await choosePlace(page, "destination", "Denv");

  const editor = tripEditor(page);
  await editor.getByRole("button", { name: "Swap origin and destination" }).click();
  await expect(placeField(page, "origin")).toHaveValue("Denver, CO");
  release();

  // Denver departs at its next full hour, so only the Load weight is left.
  await expect(editor.getByLabel("Departure time")).toHaveValue(/^\d{4}-\d{2}-\d{2}T\d{2}:00$/);
  const weight = editor.getByLabel("Load weight", { exact: true });
  await weight.fill("30,000");
  await weight.press("Enter");
  await expect(editor.getByRole("button", { name: "Plan Trip", exact: true })).toBeEnabled();
});

test("Edit Trip then Cancel restores the Trip plan, and Escape cancels too", async ({ page }) => {
  await openApp(page);
  await planWoodridgeDenver(page);
  await expect(routeSwitcher(page)).toHaveCount(3);
  const link = page.url();
  const requests = recordPlanningRequests(page);

  const launcher = page
    .getByRole("region", { name: "Trip" })
    .getByRole("button", { name: "Edit Trip" });
  const editor = await editTrip(page);
  // Every submitted value, with Re-plan Trip as the primary action.
  await expect(placeField(page, "origin")).toHaveValue("Woodridge, IL");
  await expect(placeField(page, "destination")).toHaveValue("Denver, CO");
  await expect(editor.getByLabel("Load weight", { exact: true })).toHaveValue("42,000");
  await expect(editor.getByRole("button", { name: "Re-plan Trip", exact: true })).toBeEnabled();
  // The results hide while the editor is open.
  await expect(routeSwitcher(page)).toHaveCount(0);

  await editor.getByRole("button", { name: "Swap origin and destination" }).click();
  await editor.getByLabel("Load weight", { exact: true }).fill("30,000");
  await expect(placeField(page, "origin")).toHaveValue("Denver, CO");

  // Tab stays inside the editor.
  for (let i = 0; i < 24; i += 1) await page.keyboard.press("Tab");
  expect(await focusInEditor(page)).toBe(true);
  await cancelEditor(page);

  await expect(routeSwitcher(page)).toHaveCount(3);
  await expect(launcher).toBeFocused();
  expect(page.url()).toBe(link);

  // Escape works like Cancel.
  await launcher.click();
  await expect(editor).toBeVisible();
  await editor.getByLabel("Load weight", { exact: true }).fill("10,000");
  await page.keyboard.press("Escape");
  await expect(editor).toBeHidden();
  await expect(routeSwitcher(page)).toHaveCount(3);
  await expect(launcher).toBeFocused();
  expect(page.url()).toBe(link);
  expect(requests).toEqual([]);
});
