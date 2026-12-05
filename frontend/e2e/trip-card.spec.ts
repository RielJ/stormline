import { expect, test, type Page, type Route } from "@playwright/test";

import type { PlanRequest } from "@/shared/api/types";
import { formatPlannedAt } from "@/shared/lib/local-time";
import {
  nextPlan,
  openApp,
  placeField,
  routeSwitcher,
  searchPlace,
  tripEditor,
} from "./support/app";

/** The read-only Trip card (the left region), or the phone sheet's Trip part. */
function tripCard(page: Page) {
  return page.getByRole("region", { name: "Trip" });
}

/** The Planned layout's root: whether the results show or the Trip editor hides them. */
function layout(page: Page) {
  return page.locator("[data-results]");
}

/** A button by name, also when it is hidden or inert: for "is not shown" checks. */
function anyButton(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true, includeHidden: true });
}

function shareButton(page: Page) {
  return anyButton(page, "Share Trip");
}

function banner(page: Page) {
  return page.getByRole("status").filter({ hasText: "Demo Trip · Current forecast" });
}

function recommendedRoute(page: Page) {
  return page.getByRole("complementary", { name: "Recommended route" });
}

/** Every POST /api/plan the page sends from now on. */
function recordPlans(page: Page): PlanRequest[] {
  const bodies: PlanRequest[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/plan") && r.method() === "POST") {
      bodies.push(r.postDataJSON() as PlanRequest);
    }
  });
  return bodies;
}

/** Every request to the backend the page sends from now on, as "METHOD /path". */
function recordApiRequests(page: Page): string[] {
  const sent: string[] = [];
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (url.pathname.startsWith("/api/")) sent.push(`${r.method()} ${url.pathname}`);
  });
  return sent;
}

/** Places the search mock knows, by the text typed into a field. */
const PLACES: Record<string, { label: string; lat: number; lon: number }> = {
  Joli: { label: "Joliet, IL", lat: 41.525, lon: -88.0817 },
  Auro: { label: "Aurora, IL", lat: 41.7606, lon: -88.3201 },
};

async function mockPlaceSearch(page: Page): Promise<void> {
  await page.route("**/api/geocode/suggest**", (route) => {
    // The app sends the typed text lowercased.
    const q = new URL(route.request().url()).searchParams.get("q") ?? "";
    const place = Object.entries(PLACES).find(([typed]) => typed.toLowerCase() === q)?.[1];
    return route.fulfill({ json: place ? [{ ...place, country: "US" }] : [] });
  });
}

/** Searches for a place in the Trip editor (Enter) and picks it by keyboard. */
async function choosePlace(page: Page, field: "origin" | "destination", typed: string) {
  const place = PLACES[typed];
  if (!place) throw new Error(`No mocked place for ${typed}`);
  await searchPlace(page, field, typed);
  const option = page.getByRole("option", { name: new RegExp(place.label) });
  await expect(option).toBeVisible();
  const input = placeField(page, field);
  const id = await option.getAttribute("id");
  for (let i = 0; i < 8; i++) {
    if (id && (await input.getAttribute("aria-activedescendant")) === id) break;
    await input.press("ArrowDown");
  }
  await expect(input).toHaveAttribute("aria-activedescendant", id ?? "");
  await input.press("Enter");
  await expect(input).toHaveValue(place.label);
}

/**
 * From the editor `openApp` opens past the landing: Cancel, then the Woodridge → Denver
 * preset, by keyboard. Resolves once the Trip plan's reveal is done and its Heatmap is in.
 */
async function planWoodridgeDenver(page: Page) {
  const editor = tripEditor(page);
  await editor.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(editor).toBeHidden();
  const planned = nextPlan(page);
  const heatmap = page.waitForResponse((r) =>
    new URL(r.url()).pathname.startsWith("/api/heatmap/"),
  );
  await page.getByRole("button", { name: /Woodridge, IL → Denver, CO/ }).press("Enter");
  const [plan] = await Promise.all([planned, heatmap]);
  await expect(routeSwitcher(page)).toHaveCount(3);
  await expect(page.locator("main")).toHaveAttribute("data-reveal-phase", "done");
  return plan;
}

/** Presses a Trip card footer action and waits for the editor. */
async function pressCardAction(page: Page, name: "Edit Trip" | "Plan another Trip") {
  await tripCard(page).getByRole("button", { name, exact: true }).press("Enter");
  const editor = tripEditor(page);
  await expect(editor).toBeVisible();
  return editor;
}

async function cancelByKeyboard(page: Page): Promise<void> {
  const editor = tripEditor(page);
  await editor.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(editor).toBeHidden();
}

/** Every result surface and map layer is hidden behind the editor. */
async function expectResultsHidden(page: Page): Promise<void> {
  await expect(layout(page)).toHaveAttribute("data-results", "hidden");
  for (const region of ["planned-left", "planned-right", "planned-dock"]) {
    await expect(page.getByTestId(region)).toBeHidden();
  }
  await expect(routeSwitcher(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Play all" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Drive Route / })).toHaveCount(0);
  await expect(shareButton(page)).toHaveCount(0);
}

/** The Trip plan shows again with its cards and dock. */
async function expectResultsShown(page: Page): Promise<void> {
  await expect(layout(page)).toHaveAttribute("data-results", "shown");
  for (const region of ["planned-left", "planned-right", "planned-dock"]) {
    await expect(page.getByTestId(region)).toBeVisible();
  }
  await expect(routeSwitcher(page)).toHaveCount(3);
  await expect(page.getByRole("button", { name: "Play all" })).toBeVisible();
}

test.describe("read-only Trip card", () => {
  test("the card lists the submitted Trip read-only, with when it was planned in the header", async ({
    page,
  }) => {
    await openApp(page);
    const plan = await planWoodridgeDenver(page);
    const card = tripCard(page);

    await expect(card.getByRole("heading")).toHaveText("Woodridge → Denver");
    const zone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
    const planned = formatPlannedAt(plan.forecast.planned_at, { weekday: true, timeZone: zone });
    expect(planned).toMatch(/^\w{3} \d{1,2}:\d{2} [AP]M \S+$/);
    await expect(card.locator("header")).toContainText(`Planned ${planned}`);

    await expect(card).toContainText("Woodridge, IL");
    await expect(card).toContainText("Denver, CO");
    await expect(card).toContainText("42,000 lb");
    await expect(card).toContainText("Hours of Service");
    // Read-only: no field to type in.
    await expect(card.locator("input, select, textarea")).toHaveCount(0);
    await expect(card.getByRole("textbox")).toHaveCount(0);
    // Units and Reset in the header; Edit Trip, Plan another Trip and Share Trip below.
    const header = card.locator("header");
    await expect(header.getByRole("radiogroup", { name: "Units" })).toBeVisible();
    await expect(header.getByRole("button", { name: "Reset" })).toBeVisible();
    const footer = card.locator("footer");
    for (const name of ["Edit Trip", "Plan another Trip", "Share Trip"]) {
      await expect(footer.getByRole("button", { name, exact: true })).toBeVisible();
    }
  });

  test("changing Units reformats the card and sends no request", async ({ page }) => {
    await openApp(page);
    await planWoodridgeDenver(page);
    const card = tripCard(page);
    await expect(card).toContainText("42,000 lb");
    await expect(card).toContainText("Every 25 mi");

    const sent = recordApiRequests(page);
    await card.getByRole("radio", { checked: true }).press("ArrowRight");
    await expect(card.getByRole("radio", { checked: true })).toHaveText("km");
    await expect(card).toContainText("19,051 kg");
    await expect(card).toContainText("Every 40 km");
    await expect(card).not.toContainText(" lb");
    // Wait for anything the switch might have triggered, then check nothing was sent.
    await expect(routeSwitcher(page)).toHaveCount(3);
    expect(sent).toEqual([]);
  });

  test("collapsing the card leaves planned-right visible, and its pill expands it again", async ({
    page,
  }) => {
    await openApp(page);
    await planWoodridgeDenver(page);
    const card = tripCard(page);

    await card.getByRole("button", { name: "Collapse the Trip card" }).press("Enter");
    const pill = card.getByRole("button", { name: /Woodridge → Denver\. Expand the Trip card/ });
    await expect(pill).toBeVisible();
    await expect(pill).toBeFocused();
    await expect(card.getByRole("button", { name: "Edit Trip" })).toHaveCount(0);
    await expect(page.getByTestId("planned-right")).toBeVisible();
    await expect(recommendedRoute(page)).toBeVisible();
    // The pill's tooltip says when the Trip plan was created.
    await expect(page.getByRole("tooltip")).toContainText(/^Planned \w{3} \d{1,2}:\d{2}/);

    await pill.press("Enter");
    await expect(card.getByRole("button", { name: "Edit Trip" })).toBeVisible();
    await expect(card.getByRole("button", { name: "Collapse the Trip card" })).toBeFocused();
  });
});

test.describe("Flow 3", () => {
  test("Flow 3 step 1 to step 5 Edit Trip hides the Trip plan, Cancel brings it back unchanged, and Re-plan Trip sends the edit", async ({
    page,
  }) => {
    await mockPlaceSearch(page);
    await openApp(page);
    await planWoodridgeDenver(page);
    const link = page.url();
    const plans = recordPlans(page);

    // Step 1: Edit Trip.
    const editor = await pressCardAction(page, "Edit Trip");

    // Step 2: Map mode, every submitted value, Re-plan Trip; every result is hidden.
    await expect(
      editor
        .getByRole("group", { name: "Editor mode" })
        .getByRole("button", { name: "Map", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(placeField(page, "origin")).toHaveValue("Woodridge, IL");
    await expect(placeField(page, "destination")).toHaveValue("Denver, CO");
    await expect(editor.getByLabel("Load weight", { exact: true })).toHaveValue("42,000");
    await expect(editor.getByRole("button", { name: "Re-plan Trip", exact: true })).toBeEnabled();
    await expectResultsHidden(page);

    // Step 3: only the origin changes; the destination stays in the draft.
    await choosePlace(page, "origin", "Joli");
    await expect(placeField(page, "destination")).toHaveValue("Denver, CO");

    // Step 4: Cancel brings back the submitted Trip and its Trip plan together.
    await cancelByKeyboard(page);
    await expectResultsShown(page);
    await expect(tripCard(page).getByRole("heading")).toHaveText("Woodridge → Denver");
    await expect(tripCard(page)).toContainText("Woodridge, IL");
    expect(page.url()).toBe(link);
    expect(plans).toHaveLength(0);

    // Step 5: edit again, change the origin, and Re-plan Trip.
    await pressCardAction(page, "Edit Trip");
    await expect(placeField(page, "origin")).toHaveValue("Woodridge, IL");
    await choosePlace(page, "origin", "Auro");
    const replanned = nextPlan(page, (r) => r.origin.label === "Aurora, IL");
    await tripEditor(page)
      .getByRole("button", { name: "Re-plan Trip", exact: true })
      .press("Enter");
    await replanned;
    expect(plans).toHaveLength(1);
    expect(plans[0]?.destination.label).toBe("Denver, CO");
    await expect(routeSwitcher(page)).toHaveCount(3);
    await expect(tripCard(page).getByRole("heading")).toHaveText("Aurora → Denver");
  });
});

test.describe("Flow 4", () => {
  test("Flow 4 step 1 Share Trip appears only once the reveal has finished", async ({ page }) => {
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/api/plan", async (route: Route) => {
      await held;
      await route.continue();
    });
    await openApp(page);
    await expect(shareButton(page)).toHaveCount(0);
    const editor = tripEditor(page);
    await editor.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
    await expect(editor).toBeHidden();
    await page.getByRole("button", { name: /Woodridge, IL → Denver, CO/ }).press("Enter");
    await expect(page.locator("main")).toHaveAttribute("data-reveal-phase", "waiting");
    await expect(shareButton(page)).toHaveCount(0);

    release();
    await expect(tripCard(page).getByRole("button", { name: "Share Trip" })).toBeVisible();
    await expect(page.locator("main")).toHaveAttribute("data-reveal-phase", "done");
  });

  test("Flow 4 step 3 Edit Trip hides Share Trip, the Route layers and the cards; Cancel brings them back together", async ({
    page,
  }) => {
    await openApp(page);
    await planWoodridgeDenver(page);
    await expect(tripCard(page).getByRole("button", { name: "Share Trip" })).toBeVisible();
    const plans = recordPlans(page);

    await pressCardAction(page, "Edit Trip");
    await expectResultsHidden(page);

    await cancelByKeyboard(page);
    await expectResultsShown(page);
    await expect(tripCard(page).getByRole("button", { name: "Share Trip" })).toBeVisible();
    await expect(tripCard(page).getByRole("button", { name: "Edit Trip" })).toBeFocused();
    expect(plans).toHaveLength(0);
  });

  test("Flow 4 step 7 Plan another Trip, then a Recent trip fills the draft without planning, and Cancel restores the Trip plan", async ({
    page,
  }) => {
    await openApp(page);
    await planWoodridgeDenver(page);
    const link = page.url();
    const plans = recordPlans(page);

    const editor = await pressCardAction(page, "Plan another Trip");
    await expect(
      editor
        .getByRole("group", { name: "Editor mode" })
        .getByRole("button", { name: "Describe", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(editor.getByRole("textbox", { name: "Describe your Trip" })).toHaveValue("");
    await expectResultsHidden(page);

    await editor.getByRole("button", { name: "Recent trips" }).press("Enter");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /Woodridge, IL → Denver, CO/ })
      .press("Enter");
    await expect(editor.getByRole("region", { name: "Trip proposal" })).toBeVisible();
    await expect(placeField(page, "destination")).toHaveValue("Denver, CO");
    expect(plans).toHaveLength(0);

    await cancelByKeyboard(page);
    await expectResultsShown(page);
    await expect(tripCard(page).getByRole("heading")).toHaveText("Woodridge → Denver");
    expect(page.url()).toBe(link);
    expect(plans).toHaveLength(0);
  });
});

test.describe("Flow 1 demo", () => {
  /** From the landing: Demo Trips, then Run demo on Woodridge → Denver (the first preset). */
  async function openDemo(page: Page): Promise<void> {
    await openApp(page, { enter: "landing" });
    await page.getByRole("button", { name: "Demo Trips", exact: true }).press("Enter");
    await page
      .getByRole("dialog", { name: "Demo Trips" })
      .getByRole("button", { name: "Run demo" })
      .first()
      .press("Enter");
    await expect(banner(page)).toBeVisible();
    await expect(routeSwitcher(page)).toHaveCount(3);
    await expect(page.locator("main")).toHaveAttribute("data-reveal-phase", "done");
  }

  test("Flow 1 step 12 the demo reveal ends on the standard completed page with the demo banner first", async ({
    page,
  }) => {
    await openDemo(page);
    await expect(layout(page)).toHaveAttribute("data-results", "shown");
    for (const region of ["planned-left", "planned-right", "planned-dock"]) {
      await expect(page.getByTestId(region)).toBeVisible();
    }
    await expect(tripCard(page).getByRole("heading")).toHaveText("Woodridge → Denver");
    // The banner leads the right column, above the Route decision.
    const right = page.getByTestId("planned-right");
    await expect(right.getByRole("status").first()).toContainText("Demo Trip · Current forecast");
    const bannerBox = await banner(page).boundingBox();
    const decisionBox = await recommendedRoute(page).boundingBox();
    if (!bannerBox || !decisionBox) throw new Error("No banner or Route decision box");
    expect(bannerBox.y).toBeLessThan(decisionBox.y);
  });

  test("Flow 1 step 13 comparison, Checkpoints, the Heatmap and playback work while every edit, share and history action is unavailable", async ({
    page,
  }) => {
    const heatmap = page.waitForResponse((r) =>
      new URL(r.url()).pathname.startsWith("/api/heatmap/"),
    );
    await openDemo(page);
    const plans = recordPlans(page);

    for (const name of [
      "Edit Trip",
      "Re-plan Trip",
      "Plan another Trip",
      "Update forecast",
      "Share Trip",
    ]) {
      await expect(anyButton(page, name)).toHaveCount(0);
    }
    const footer = tripCard(page).locator("footer");
    await expect(footer.getByRole("button")).toHaveText([
      "Plan your own Trip",
      "Choose another demo",
    ]);

    // Comparison: another Route's tab.
    await routeSwitcher(page).nth(1).press("Enter");
    await expect(routeSwitcher(page).nth(1)).toHaveAttribute("aria-selected", "true");

    // Checkpoints: the worst one opens its detail.
    const worst = page.getByRole("button", { name: /Worst checkpoint/ });
    await worst.press("Enter");
    const detail = page.getByRole("dialog", { name: /^Checkpoint · mile / });
    await expect(detail).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(detail).toBeHidden();

    // The Heatmap loads.
    expect((await heatmap).ok()).toBe(true);
    await expect(page.getByRole("status", { name: "Loading Heatmap" })).toHaveCount(0);

    // Playback: Play all runs and exits.
    const playAll = page.getByRole("button", { name: "Play all" });
    await expect(playAll).toBeEnabled({ timeout: 15_000 });
    await playAll.press("Enter");
    const status = page.getByTestId("playback-pill");
    await expect(status).toBeVisible();
    await status.getByRole("button", { name: "Exit playback" }).press("Enter");
    await expect(status).toHaveCount(0, { timeout: 15_000 });

    // No planning, and no Recent trip.
    expect(plans).toHaveLength(0);
    const stored = await page.evaluate(() => JSON.stringify(window.localStorage));
    expect(stored).not.toContain("Denver");
  });

  test("Flow 1 step 14 Plan your own Trip opens a fresh editor, and Choose another demo returns to the preset chooser", async ({
    page,
  }) => {
    await openDemo(page);
    await tripCard(page).getByRole("button", { name: "Plan your own Trip" }).press("Enter");
    const editor = tripEditor(page);
    await expect(editor).toBeVisible();
    await expect(editor.getByRole("textbox", { name: "Describe your Trip" })).toHaveValue("");
    await expect(banner(page)).toHaveCount(0);

    // Again from a fresh demo: Choose another demo.
    await openDemo(page);
    await tripCard(page).getByRole("button", { name: "Choose another demo" }).press("Enter");
    const chooser = page.getByRole("dialog", { name: "Demo Trips" });
    await expect(chooser).toBeVisible();
    await expect(chooser.getByRole("button", { name: "Run demo" })).toHaveCount(4);
    await expect(banner(page)).toHaveCount(0);
  });
});
