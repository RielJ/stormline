import { expect, test, type Page } from "@playwright/test";

import { recordRequests } from "./support/ambient";
import { openApp, tripEditor, formButton, heroPlanButton, placeField } from "./support/app";

/** Every Risk level's name; the landing shows none of them as a label. */
const RISK_NAMES = ["Low", "Moderate", "High", "Severe", "No Travel", "Unknown"];

function hero(page: Page) {
  return page.getByTestId("landing-hero");
}

/** The hero's Describe input, with Plan beside it. */
function describeStart(page: Page) {
  return hero(page).getByRole("form", { name: "Describe your Trip" });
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

  test("Flow 1 step 2 the hero shows the mark, headline, explanation, a Describe input and its actions only", async ({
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
    await expect(
      describeStart(page).getByRole("textbox", { name: "Describe your Trip" }),
    ).toBeVisible();
    await expect(hero(page).getByRole("button")).toHaveText([
      "Plan",
      "Fill in the form instead",
      "Demo Trips",
    ]);
    // No top navigation, sign-up copy, route chips or forecast scrubber.
    await expect(page.getByRole("navigation")).toHaveCount(0);
    await expect(page.getByRole("slider")).toHaveCount(0);
    await expect(page.getByText(/sign up/i)).toHaveCount(0);
    await expectNoWeatherData(page);
    expect(requests.unexpected()).toEqual([]);
  });

  test("Flow 1 step 3 Plan with no text cuts to the editor on its command bar", async ({
    page,
  }) => {
    const requests = recordRequests(page);
    await openLanding(page);
    await heroPlanButton(page).press("Enter");

    const editor = tripEditor(page);
    await expect(editor).toBeVisible();
    await expect(editor.getByRole("textbox", { name: "Describe your Trip" })).toBeFocused();
    await expect(editor.getByRole("textbox", { name: "Describe your Trip" })).toHaveValue("");
    await expect(hero(page)).toHaveCount(0);
    expect(requests.unexpected()).toEqual([]);

    // Cancel goes back where Plan came from: the landing.
    await editor.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
    await expect(editor).toBeHidden();
    await expect(hero(page)).toBeVisible();
    await expect(plannerCards(page)).toHaveCount(0);
  });

  test("Fill in the form instead opens the editor on Origin, and Cancel returns to the landing", async ({
    page,
  }) => {
    const requests = recordRequests(page);
    await openLanding(page);
    await formButton(page).press("Enter");

    const editor = tripEditor(page);
    await expect(editor).toBeVisible();
    await expect(placeField(page, "origin")).toBeFocused();
    await expect(hero(page)).toHaveCount(0);
    expect(requests.unexpected()).toEqual([]);

    await editor.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
    await expect(editor).toBeHidden();
    await expect(hero(page)).toBeVisible();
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

    test("the hero spans the width, the Describe input comes first, and the chooser is a sheet", async ({
      page,
    }) => {
      await openLanding(page);
      const card = await hero(page).boundingBox();
      const describe = await describeStart(page).boundingBox();
      const form = await formButton(page).boundingBox();
      const demo = await demoTrips(page).boundingBox();
      if (!card || !describe || !form || !demo) throw new Error("The hero parts have no box");
      // The hero spans the width with 12 px insets.
      expect(card.x).toBeCloseTo(12, 0);
      expect(card.x + card.width).toBeCloseTo(390 - 12, 0);
      // The Describe input, then the two quiet actions side by side on one row.
      expect(describe.y + describe.height).toBeLessThanOrEqual(form.y);
      expect(Math.abs(form.y - demo.y)).toBeLessThan(2);
      expect(form.x + form.width).toBeLessThan(demo.x);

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
