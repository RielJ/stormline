import { expect, test, type Page, type Route } from "@playwright/test";

import type { PlanRequest } from "@/shared/api/types";

import {
  openApp,
  planTripButton,
  placeField,
  routeSwitcher,
  searchPlace,
  tripEditor,
  gotoWoodridgeDenver,
} from "./support/app";
import { DEMO_REPLAY_FILES, FIRST_DEMO, recordReplayFetches } from "./support/demo";

/** Places the search mock knows, by the text typed into a field. */
const PLACES: Record<string, { label: string; lat: number; lon: number }> = {
  Woodr: { label: "Woodridge, IL", lat: 41.747, lon: -88.0503 },
  Denv: { label: "Denver, CO", lat: 39.7392, lon: -104.9903 },
  Joli: { label: "Joliet, IL", lat: 41.525, lon: -88.0817 },
};

async function mockPlaceSearch(page: Page): Promise<void> {
  await page.route("**/api/geocode/suggest**", (route) => {
    // The app sends the typed text lowercased.
    const q = new URL(route.request().url()).searchParams.get("q") ?? "";
    const place = Object.entries(PLACES).find(([typed]) => typed.toLowerCase() === q)?.[1];
    return route.fulfill({ json: place ? [{ ...place, country: "US" }] : [] });
  });
}

/** Searches for a place in the Trip editor (Enter) and picks it. */
async function choosePlace(page: Page, field: "origin" | "destination", typed: string) {
  const place = PLACES[typed];
  if (!place) throw new Error(`No mocked place for ${typed}`);
  await searchPlace(page, field, typed);
  const option = page.getByRole("option", { name: new RegExp(place.label) });
  await expect(option).toBeVisible();
  // By keyboard: move the active option down to the place, then Enter chooses it.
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
 * Opens the app past the landing by keyboard: Plan a Trip, then the editor's Map mode. The
 * keyboard, because Playwright WebKit on macOS sends mouse clicks to the wrong place.
 */
async function openEditor(page: Page): Promise<void> {
  await openApp(page, { enter: "landing" });
  await page.getByRole("button", { name: "Plan a Trip", exact: true }).press("Enter");
  const editor = tripEditor(page);
  await expect(editor).toBeVisible();
  const map = editor
    .getByRole("group", { name: "Editor mode" })
    .getByRole("button", { name: "Map", exact: true });
  if ((await map.getAttribute("aria-pressed")) !== "true") await map.press("Enter");
  await expect(map).toHaveAttribute("aria-pressed", "true");
  await expect(editor.getByRole("textbox", { name: "Describe your Trip" })).toHaveCount(0);
}

/** Opens the Woodridge → Denver shared link, which plans that Trip. */
async function planPreset(page: Page): Promise<void> {
  await gotoWoodridgeDenver(page);
}

/** Every POST /api/plan the page sends from now on. */
function recordPlans(page: Page): PlanRequest[] {
  const bodies: PlanRequest[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/plan") && r.method() === "POST")
      bodies.push(r.postDataJSON() as PlanRequest);
  });
  return bodies;
}

/** A gate for a routed request: `release()` lets the held handler go on. */
function gate(): { held: Promise<void>; release: () => void } {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { held, release };
}

/** The Waiting card; the same element for every planning path and for the waking server. */
function waitingCard(page: Page) {
  return page.getByTestId("waiting-card");
}

function failureCard(page: Page) {
  return page.getByTestId("plan-error");
}

/** Pixels between the map credits' bottom edge and the window's. */
function creditsGap(page: Page): Promise<number> {
  return page
    .locator(".maplibregl-ctrl-bottom-left")
    .evaluate((el) => window.innerHeight - el.getBoundingClientRect().bottom);
}

function revealPhase(page: Page) {
  return page.locator("main");
}

/** A button by name, also when it is hidden or inert: for "is not shown" checks. */
function anyButton(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true, includeHidden: true });
}

/** No earlier Trip plan shows: no Route switcher, result card, playback control or Share Trip. */
async function expectNoPlanShown(page: Page): Promise<void> {
  await expect(routeSwitcher(page)).toHaveCount(0);
  await expect(page.getByRole("complementary", { name: "Recommended route" })).toBeHidden();
  await expect(page.getByRole("button", { name: /^Drive Route / })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Play all" })).toHaveCount(0);
  await expect(anyButton(page, "Share Trip")).toBeHidden();
}

test.describe("Waiting card", () => {
  test("Flow 2 step 12 Plan Trip sends the only POST /api/plan and shows the Waiting card", async ({
    page,
  }) => {
    await mockPlaceSearch(page);
    const plans = recordPlans(page);
    const { held, release } = gate();
    await page.route("**/api/plan", async (route) => {
      await held;
      await route.continue();
    });
    await openEditor(page);

    await choosePlace(page, "origin", "Woodr");
    await choosePlace(page, "destination", "Denv");
    const editor = tripEditor(page);
    const departure = editor.getByLabel("Departure time");
    await departure.fill("2026-12-03T09:00");
    await departure.press("Enter");
    const weight = editor.getByLabel("Load weight", { exact: true });
    await weight.fill("38,000");
    await weight.press("Enter");
    expect(plans).toHaveLength(0);

    await planTripButton(page).press("Enter");
    await expect.poll(() => plans.length).toBe(1);
    await expect(editor).toBeHidden();
    await expect(waitingCard(page)).toContainText("Preparing your Trip plan…");
    await expect(waitingCard(page)).toHaveAttribute("role", "status");
    await expect(page.getByTestId("product-fact")).not.toBeEmpty();
    await expect(revealPhase(page)).toHaveAttribute("data-reveal-phase", "waiting");
    await expectNoPlanShown(page);
    // No dock is drawn while waiting: the map credits sit at the bottom edge, not where the
    // dock will be.
    await expect.poll(() => creditsGap(page)).toBeLessThan(16);

    release();
    await expect(routeSwitcher(page)).toHaveCount(3);
    await expect(waitingCard(page)).toHaveCount(0);
    expect(plans).toHaveLength(1);
    // With the dock shown, the credits sit above it again.
    await expect.poll(() => creditsGap(page)).toBeGreaterThan(100);
  });

  test("Flow 3 step 6 to step 9 a failed re-plan shows the Waiting card, then one failure card, and Return to previous plan restores both", async ({
    page,
  }) => {
    await mockPlaceSearch(page);
    const plans = recordPlans(page);
    const second = gate();
    await page.route("**/api/plan", async (route: Route) => {
      if (plans.length < 2) return route.continue();
      await second.held;
      return route.fulfill({
        status: 503,
        json: { code: "weather_unavailable", message: "Every weather provider failed." },
      });
    });
    await openEditor(page);
    await planPreset(page);
    await expect(routeSwitcher(page)).toHaveCount(3);
    const tripCard = page.getByRole("region", { name: "Trip" });
    await expect(tripCard).toContainText("Woodridge → Denver");

    // Step 5: change the origin and re-plan.
    await tripCard.getByRole("button", { name: "Edit Trip" }).press("Enter");
    const editor = tripEditor(page);
    await expect(editor).toBeVisible();
    await choosePlace(page, "origin", "Joli");
    await editor.getByRole("button", { name: "Re-plan Trip", exact: true }).press("Enter");

    // Step 6: the old Trip plan is gone; the same Waiting state as a first plan shows.
    await expect.poll(() => plans.length).toBe(2);
    expect(plans[1]?.origin.label).toBe("Joliet, IL");
    await expect(waitingCard(page)).toContainText("Preparing your Trip plan…");
    await expect(revealPhase(page)).toHaveAttribute("data-reveal-phase", "waiting");
    await expectNoPlanShown(page);

    // Step 7: one failure card, with nothing of the old plan behind it.
    second.release();
    const failure = failureCard(page);
    await expect(failure).toBeVisible();
    await expect(waitingCard(page)).toHaveCount(0);
    await expectNoPlanShown(page);

    // Step 8: Retry, Edit Trip and Return to previous plan; Edit Trip opens Map mode with
    // the Trip that failed, and Cancel comes back to the failure card.
    await expect(failure.getByRole("button", { name: "Retry" })).toBeVisible();
    await expect(failure.getByRole("button", { name: "Return to previous plan" })).toBeVisible();
    await failure.getByRole("button", { name: "Edit Trip" }).press("Enter");
    await expect(editor).toBeVisible();
    await expect(
      editor.getByRole("group", { name: "Editor mode" }).getByRole("button", { name: "Map" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(placeField(page, "origin")).toHaveValue("Joliet, IL");
    await editor.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
    await expect(editor).toBeHidden();
    await expect(failure).toBeVisible();
    await expectNoPlanShown(page);

    // Step 9: the previous inputs and Trip plan come back together, with no request.
    await failure.getByRole("button", { name: "Return to previous plan" }).press("Enter");
    await expect(failure).toHaveCount(0);
    await expect(routeSwitcher(page)).toHaveCount(3);
    await expect(tripCard).toContainText("Woodridge → Denver");
    await expect(tripCard).not.toContainText("Joliet");
    await expect(revealPhase(page)).toHaveAttribute("data-reveal-phase", "done");
    expect(plans).toHaveLength(2);
  });

  test("Retry on the failure card returns to the Waiting card and plans the Trip", async ({
    page,
  }) => {
    let fail = true;
    const retry = gate();
    await page.route("**/api/plan", async (route) => {
      if (fail) {
        return route.fulfill({
          status: 503,
          json: { code: "weather_unavailable", message: "Every weather provider failed." },
        });
      }
      await retry.held;
      return route.continue();
    });
    await openEditor(page);
    await gotoWoodridgeDenver(page);
    const failure = failureCard(page);
    await expect(failure).toBeVisible();
    await expectNoPlanShown(page);
    // A first plan has nothing to return to.
    await expect(failure.getByRole("button", { name: "Return to previous plan" })).toHaveCount(0);

    fail = false;
    await failure.getByRole("button", { name: "Retry" }).press("Enter");
    await expect(waitingCard(page)).toContainText("Preparing your Trip plan…");
    await expect(failure).toHaveCount(0);
    retry.release();
    await expect(routeSwitcher(page)).toHaveCount(3);
  });

  test("Run demo holds its recording behind the same Waiting card, with both endpoint pins and no Route", async ({
    page,
  }) => {
    const replays = recordReplayFetches(page);
    const { held, release } = gate();
    await page.route(DEMO_REPLAY_FILES, async (route) => {
      await held;
      await route.continue();
    });
    await openApp(page, { enter: "landing" });
    await page.getByRole("button", { name: "Demo Trips", exact: true }).press("Enter");
    await page
      .getByRole("dialog", { name: "Demo Trips" })
      .getByRole("button", { name: "Run demo" })
      .first()
      .press("Enter");

    await expect.poll(() => replays.length).toBe(1);
    await expect(waitingCard(page)).toContainText("Preparing your Trip plan…");
    await expect(revealPhase(page)).toHaveAttribute("data-reveal-phase", "waiting");
    await expect(page.getByTestId("endpoint-pin-origin")).toBeVisible();
    await expect(page.getByTestId("endpoint-pin-destination")).toBeVisible();
    await expectNoPlanShown(page);
    // The demo banner enters with the cards, not with the Waiting card.
    await expect(
      page.getByRole("status").filter({ hasText: "Demo Trip · Recorded forecast" }),
    ).toHaveCount(0);

    release();
    await expect(routeSwitcher(page)).toHaveCount(FIRST_DEMO.plan.routes.length);
    await expect(page.getByTestId("endpoint-pin-origin")).toHaveCount(0);
    expect(replays).toHaveLength(1);
  });

  test("the waking server shows in the same Waiting card until GET /api/health answers", async ({
    page,
  }) => {
    const { held, release } = gate();
    await page.route(
      (url) => url.pathname === "/api/health",
      async (route) => {
        await held;
        await route.continue();
      },
    );
    await openApp(page, { awake: false, enter: "landing" });

    const card = waitingCard(page);
    await expect(card).toContainText("Waking the server…");
    await expect(card).toHaveAttribute("role", "status");
    await expect(card.getByText(/^\d+ s$/)).toBeVisible();
    await expect(page.getByTestId("product-fact")).not.toBeEmpty();

    release();
    await expect(card).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Plan a Trip", exact: true })).toBeVisible();
  });
});
