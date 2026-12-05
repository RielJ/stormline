import { expect, test, type Page, type Request } from "@playwright/test";

import { recordRequests } from "./support/ambient";
import { nextPlan, openApp, routeSwitcher, tripEditor } from "./support/app";

/** Every Risk level's name; the landing shows none of them as a label. */
const RISK_NAMES = ["Low", "Moderate", "High", "Severe", "No Travel", "Unknown"];

/** The keys of a normal Trip's POST /api/plan body: a demo adds nothing to it. */
const TRIP_KEYS = [
  "departure_local",
  "destination",
  "hos",
  "hos_driven_h",
  "hos_since_break_h",
  "interval_mi",
  "load_lb",
  "origin",
];

function hero(page: Page) {
  return page.getByTestId("landing-hero");
}

function planATrip(page: Page) {
  return page.getByRole("button", { name: "Plan a Trip", exact: true });
}

function demoTrips(page: Page) {
  return page.getByRole("button", { name: "Demo Trips", exact: true });
}

/** The Demo Trips chooser: the desktop popover or the phone sheet. */
function chooser(page: Page) {
  return page.getByRole("dialog", { name: "Demo Trips" });
}

function runDemoButtons(page: Page) {
  return chooser(page).getByRole("button", { name: "Run demo" });
}

/** The planner's cards: the Trip card (or phone sheet) and the right card. */
function plannerCards(page: Page) {
  return page.getByRole("region", { name: "Trip" });
}

/** Opens `/` on the landing and checks the planner's cards are not on the page. */
async function openLanding(page: Page): Promise<void> {
  await openApp(page, { enter: "landing" });
  await expect(hero(page)).toBeVisible();
  await expect(plannerCards(page)).toHaveCount(0);
  await expect(page.getByTestId("recommendation-card")).toHaveCount(0);
  await expect(page.getByTestId("trip-card")).toHaveCount(0);
}

/** Nothing on the page reads as forecast data: no legend, Risk name or time of day. */
async function expectNoWeatherData(page: Page): Promise<void> {
  for (const name of RISK_NAMES) {
    await expect(page.getByText(name, { exact: true })).toHaveCount(0);
  }
  await expect(page.getByText(/legend/i)).toHaveCount(0);
  const text = await page.locator("body").innerText();
  expect(text).not.toMatch(/\b\d{1,2}:\d{2}\b/);
  expect(text).not.toMatch(/\b(AM|PM)\b/);
}

test.describe("landing", () => {
  test("Flow 1 step 1 / opens the landing on the map, with no API request", async ({ page }) => {
    const requests = recordRequests(page);
    await openLanding(page);
    await expect(page.locator(".maplibregl-canvas")).toBeVisible();
    await expect(tripEditor(page)).toHaveCount(0);
    await expectNoWeatherData(page);
    expect(requests.unexpected()).toEqual([]);
  });

  test("Flow 1 step 2 the hero shows the mark, headline, explanation and two actions only", async ({
    page,
  }) => {
    const requests = recordRequests(page);
    await openLanding(page);
    await expect(hero(page).getByText("Stormline", { exact: true })).toBeVisible();
    await expect(
      hero(page).getByRole("heading", {
        name: "Route trucks around the weather they’ll actually meet.",
      }),
    ).toBeVisible();
    await expect(
      hero(page).getByText(/^Each Checkpoint is forecast for the hour the truck reaches it\./),
    ).toBeVisible();
    await expect(hero(page).getByRole("button")).toHaveText(["Plan a Trip", "Demo Trips"]);
    // No top navigation, sign-up copy, route chips or forecast scrubber.
    await expect(page.getByRole("navigation")).toHaveCount(0);
    await expect(page.getByRole("slider")).toHaveCount(0);
    await expect(page.getByText(/sign up/i)).toHaveCount(0);
    await expectNoWeatherData(page);
    expect(requests.unexpected()).toEqual([]);
  });

  test("Flow 1 step 3 Plan a Trip cuts to the Describe editor", async ({ page }) => {
    const requests = recordRequests(page);
    await openLanding(page);
    await planATrip(page).press("Enter");

    const editor = tripEditor(page);
    await expect(editor).toBeVisible();
    await expect(
      editor
        .getByRole("group", { name: "Editor mode" })
        .getByRole("button", { name: "Describe", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(editor.getByRole("textbox", { name: "Describe your Trip" })).toBeFocused();
    await expect(hero(page)).toHaveCount(0);
    expect(requests.unexpected()).toEqual([]);

    // Past the landing, the planner's cards are back behind the editor.
    await editor.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
    await expect(editor).toBeHidden();
    await expect(plannerCards(page)).toBeVisible();
    await expect(page.getByTestId("recommendation-card")).toBeVisible();
  });

  test("Flow 1 step 9 Demo Trips lists the four presets without a request", async ({ page }) => {
    const requests = recordRequests(page);
    await openLanding(page);
    await demoTrips(page).press("Enter");

    await expect(chooser(page)).toBeVisible();
    const rows = chooser(page).getByTestId("demo-preset");
    await expect(rows).toHaveCount(4);
    await expect(rows.nth(0)).toContainText("Woodridge, IL → Denver, CO");
    await expect(rows.nth(0)).toContainText("42,000 lb");
    await expect(rows.nth(1)).toContainText("Chicago, IL → Minneapolis, MN");
    await expect(rows.nth(2)).toContainText("Chicago, IL → Dallas, TX");
    await expect(rows.nth(3)).toContainText("Chicago, IL → Toronto, ON");
    await expect(runDemoButtons(page)).toHaveCount(4);
    await expectNoWeatherData(page);
    expect(requests.unexpected()).toEqual([]);
  });

  test("Flow 1 step 11 Run demo plans the preset once, at the next full hour", async ({ page }) => {
    const plans: Request[] = [];
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/api/plan" && request.method() === "POST") {
        plans.push(request);
      }
    });
    await openLanding(page);
    await demoTrips(page).press("Enter");
    const planned = nextPlan(page);
    await runDemoButtons(page).first().press("Enter");
    await planned;

    await expect(chooser(page)).toHaveCount(0);
    await expect(hero(page)).toHaveCount(0);
    await expect(routeSwitcher(page).first()).toHaveAccessibleName(/^Route A, recommended\b/);
    expect(plans).toHaveLength(1);
    const body = plans[0]?.postDataJSON();
    expect(Object.keys(body).toSorted()).toEqual(TRIP_KEYS);
    // BROWSER_NOW is 07:30 in Chicago, the origin's zone: the next full hour is 08:00.
    expect(body).toMatchObject({
      origin: { label: "Woodridge, IL" },
      destination: { label: "Denver, CO" },
      departure_local: "2026-12-03T08:00",
      load_lb: 42_000,
    });
  });

  test("the chooser moves with the arrow keys, closes on Escape and gives focus back", async ({
    page,
  }) => {
    await openLanding(page);
    await demoTrips(page).click();
    const runs = runDemoButtons(page);
    // Opening it (openDemoChooser) puts focus on the first preset.
    await expect(runs.nth(0)).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(runs.nth(1)).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    await expect(runs.nth(3)).toBeFocused();
    await page.keyboard.press("Home");
    await expect(runs.nth(0)).toBeFocused();

    await page.keyboard.press("Escape");
    await expect(chooser(page)).toHaveCount(0);
    await expect(demoTrips(page)).toBeFocused();
    await expect(hero(page)).toBeVisible();
  });

  test.describe("on a phone", () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test("the actions stack with Plan a Trip first, and the chooser is a sheet", async ({
      page,
    }) => {
      await openLanding(page);
      const plan = await planATrip(page).boundingBox();
      const demo = await demoTrips(page).boundingBox();
      if (!plan || !demo) throw new Error("The hero actions have no box");
      expect(plan.y + plan.height).toBeLessThanOrEqual(demo.y);
      expect(Math.abs(plan.x - demo.x)).toBeLessThan(1);
      // The hero spans the width with 16 px insets.
      expect(plan.x).toBeCloseTo(16, 0);
      expect(plan.x + plan.width).toBeCloseTo(390 - 16, 0);

      await demoTrips(page).click();
      const sheet = chooser(page);
      await expect(sheet).toBeVisible();
      await expect(sheet).toHaveAttribute("aria-modal", "true");
      await expect(runDemoButtons(page).first()).toBeFocused();
      // Once it has risen, the sheet spans the width and sits on the bottom edge.
      await expect
        .poll(async () => {
          const box = await sheet.boundingBox();
          return box && [Math.round(box.width), Math.round(box.y + box.height)];
        })
        .toEqual([390, 844]);

      await page.keyboard.press("Escape");
      await expect(sheet).toHaveCount(0);
      await expect(demoTrips(page)).toBeFocused();
    });
  });
});
