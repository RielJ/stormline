import { expect, test, type Page } from "@playwright/test";

import type { PlanRequest } from "@/shared/api/types";

import {
  BLANK_STYLE,
  BROWSER_NOW,
  nextPlan,
  openApp,
  placeField,
  routeSwitcher,
  searchPlace,
  tripEditor,
} from "./support/app";

/** A complete canonical Trip link: Woodridge → Denver, 42,000 lb, departing 08:00 local. */
const CANONICAL =
  "from=Woodridge%2C+IL&from_at=41.747,-88.0503&to=Denver%2C+CO&to_at=39.7392,-104.9903" +
  "&depart=2026-12-03T08:00&load=42000";

/** Every POST /api/plan body the page sends from now on, in order. */
function recordPlanRequests(page: Page): PlanRequest[] {
  const bodies: PlanRequest[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/plan") && r.method() === "POST") {
      bodies.push(r.postDataJSON() as PlanRequest);
    }
  });
  return bodies;
}

/** Opens a link straight away, with the same fixed clock and blank map style as openApp. */
async function openLink(page: Page, search: string): Promise<void> {
  await page.clock.setFixedTime(BROWSER_NOW);
  await page.route("https://tiles.openfreemap.org/**", (route) =>
    route.request().url().includes("/styles/")
      ? route.fulfill({ json: BLANK_STYLE })
      : route.abort(),
  );
  await page.goto(`/?${search}`);
}

const SUGGESTIONS: Record<string, { label: string; lat: number; lon: number }> = {
  Woodr: { label: "Woodridge, IL", lat: 41.747, lon: -88.0503 },
  Denv: { label: "Denver, CO", lat: 39.7392, lon: -104.9903 },
};

/** Picks a place for a Trip endpoint in the Trip editor by searching for it (Enter). */
async function choosePlace(page: Page, field: "origin" | "destination", typed: string) {
  const place = SUGGESTIONS[typed];
  if (!place) throw new Error(`No suggestion for ${typed}`);
  await searchPlace(page, field, typed);
  await page.getByRole("option", { name: new RegExp(place.label) }).click();
  await expect(placeField(page, field)).toHaveValue(place.label);
}

/**
 * The planned Trip's card offers Edit Trip, whose editor's primary action is Re-plan Trip.
 * Driven by keyboard.
 */
async function expectReplanOffered(page: Page) {
  await page
    .getByRole("region", { name: "Trip" })
    .getByRole("button", { name: "Edit Trip" })
    .press("Enter");
  const editor = tripEditor(page);
  await expect(editor.getByRole("button", { name: "Re-plan Trip", exact: true })).toBeVisible();
  await editor.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(editor).toBeHidden();
}

test("Flow 4 step 4: opening a complete canonical Trip link plans it exactly once", async ({
  page,
}) => {
  const requests = recordPlanRequests(page);
  const planned = nextPlan(page);
  await openLink(page, CANONICAL);
  await planned;

  await expect(routeSwitcher(page).first()).toHaveAccessibleName(/^Route A, recommended\b/);
  await expectReplanOffered(page);
  expect(requests).toHaveLength(1);
  expect(requests[0]?.load_lb).toBe(42_000);
  expect(requests[0]?.departure_local).toBe("2026-12-03T08:00");
});

test("editing every Trip field sends no plan request until Plan Trip", async ({ page }) => {
  await page.route("**/api/geocode/suggest**", (route) => {
    // The app sends the typed text lowercased.
    const q = new URL(route.request().url()).searchParams.get("q") ?? "";
    const place = Object.entries(SUGGESTIONS).find(([typed]) => typed.toLowerCase() === q)?.[1];
    return route.fulfill({ json: place ? [{ ...place, country: "US" }] : [] });
  });
  const requests = recordPlanRequests(page);
  await openApp(page);

  // The Trip editor opens on load with no Trip; every field is edited there.
  const trip = tripEditor(page);
  const plan = trip.getByRole("button", { name: "Plan Trip", exact: true });
  await expect(plan).toBeDisabled();

  await choosePlace(page, "origin", "Woodr");
  await choosePlace(page, "destination", "Denv");

  const departure = trip.getByLabel("Departure time");
  await departure.fill("2026-12-03T09:00");
  await departure.press("Enter");

  // Still missing the Load weight, so the button stays disabled.
  await expect(plan).toBeDisabled();
  const weight = trip.getByLabel("Load weight", { exact: true });
  await weight.fill("38,000");
  await weight.press("Enter");
  await expect(weight).toHaveValue("38,000");

  // Trip details is always shown, with its defaults.
  await trip.getByRole("radio", { name: "Every 10 mi" }).click();
  const hos = trip.getByRole("switch", { name: "Hours of Service" });
  await hos.click();
  await expect(hos).not.toBeChecked();
  await hos.click();
  await expect(hos).toBeChecked();
  const driven = trip.getByLabel("Driven so far this shift");
  await driven.fill("2");
  await driven.press("Enter");
  const since = trip.getByLabel("Driven since the last Break");
  await since.fill("1");
  await since.press("Enter");
  // The link follows the committed Trip, which the draft does not change until Plan Trip.
  expect(new URL(page.url()).search).toBe("");

  expect(requests).toHaveLength(0);
  await expect(trip).toBeVisible();

  const sent = page.waitForRequest((r) => r.url().endsWith("/api/plan") && r.method() === "POST");
  await expect(plan).toBeEnabled();
  await plan.click();
  const body = (await sent).postDataJSON() as PlanRequest;
  expect(body).toMatchObject({
    origin: { label: "Woodridge, IL" },
    destination: { label: "Denver, CO" },
    departure_local: "2026-12-03T09:00",
    load_lb: 38_000,
    interval_mi: 10,
    hos: true,
    hos_driven_h: 2,
    hos_since_break_h: 1,
  });
  await expect(trip).toBeHidden();
  await expect.poll(() => new URL(page.url()).searchParams.get("since_break")).toBe("1");
  await expectReplanOffered(page);
  expect(requests).toHaveLength(1);
});

test("a legacy scenario=stress link plans once and the link drops the parameter", async ({
  page,
}) => {
  const requests = recordPlanRequests(page);
  const planned = nextPlan(page);
  await openLink(page, `${CANONICAL}&scenario=stress`);
  await planned;

  await expect.poll(() => new URL(page.url()).searchParams.has("scenario")).toBe(false);
  expect(new URL(page.url()).searchParams.get("load")).toBe("42000");
  await expectReplanOffered(page);
  expect(requests).toHaveLength(1);
  expect(requests[0]).not.toHaveProperty("scenario");
});
