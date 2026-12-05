import { expect, test, type Page, type Route } from "@playwright/test";

import type { InterpretRequest, InterpretResponse, PlaceCandidate } from "@/shared/api/types";

import {
  cancelEditor,
  editTrip,
  nextPlan,
  openApp,
  placeField,
  planWoodridgeDenver,
  routeSwitcher,
  tripEditor,
} from "./support/app";

const WOODRIDGE_IL = { label: "Woodridge, IL", lat: 41.747, lon: -88.0503 };
const WOODRIDGE_ON = { label: "Woodbridge, ON", lat: 43.7834, lon: -79.5996 };
const DENVER = { label: "Denver, CO", lat: 39.7392, lon: -104.9903 };
/** The Woodridge → Denver recordings' departure (see BROWSER_NOW). */
const DEPARTURE = "2026-12-03T08:00";

function candidate(
  place: { label: string; lat: number; lon: number },
  extra: Partial<PlaceCandidate> = {},
): PlaceCandidate {
  return {
    ...place,
    country: "US",
    timezone: "America/Chicago",
    departure_local: null,
    departure_error: null,
    ...extra,
  };
}

/**
 * "Woodridge to Denver, 42,000 lb, 8 AM": two origins match, so the origin, and with it the
 * Departure time, waits for a choice.
 */
const TWO_ORIGINS: InterpretResponse = {
  request_id: "e2e",
  source: "groq",
  proposal: {
    origin: null,
    destination: DENVER,
    departure_local: null,
    load_lb: 42_000,
    load_display: { value: 42_000, unit: "lb" },
    interval_mi: 25,
    hos: true,
    hos_driven_h: 0,
    hos_since_break_h: 0,
    units: "us",
  },
  origin: {
    text: "Woodridge",
    status: "ambiguous",
    candidates: [
      candidate(WOODRIDGE_IL, { departure_local: DEPARTURE }),
      candidate(WOODRIDGE_ON, {
        country: "CA",
        timezone: "America/Toronto",
        departure_local: DEPARTURE,
      }),
    ],
  },
  destination: {
    text: "Denver",
    status: "matched",
    candidates: [candidate(DENVER, { timezone: "America/Denver" })],
  },
  from_text: ["origin", "destination", "departure_local", "load_lb"],
  missing: [],
  invalid: [],
};

/** "30,000 lb": only the Load weight. */
const LOAD_ONLY: InterpretResponse = {
  ...TWO_ORIGINS,
  proposal: { ...TWO_ORIGINS.proposal, origin: null, destination: null, load_lb: 30_000 },
  origin: { text: null, status: "missing", candidates: [] },
  destination: { text: null, status: "missing", candidates: [] },
  from_text: ["load_lb"],
  missing: ["origin", "destination", "departure_local"],
};

/** Answers POST /api/trip/interpret with `reply` and lists each request body. */
async function mockInterpret(
  page: Page,
  reply: InterpretResponse | ((route: Route) => Promise<void>),
): Promise<InterpretRequest[]> {
  const bodies: InterpretRequest[] = [];
  await page.route("**/api/trip/interpret", (route) => {
    bodies.push(route.request().postDataJSON());
    return typeof reply === "function" ? reply(route) : route.fulfill({ json: reply });
  });
  return bodies;
}

/** Counts the POST /api/trip/interpret requests the page sends from now on. */
function countInterpretRequests(page: Page): { readonly count: number } {
  const counter = { count: 0 };
  page.on("request", (r) => {
    if (r.url().endsWith("/api/trip/interpret") && r.method() === "POST") counter.count += 1;
  });
  return counter;
}

function modeButton(page: Page, mode: "Describe" | "Map") {
  return tripEditor(page)
    .getByRole("group", { name: "Editor mode" })
    .getByRole("button", { name: mode, exact: true });
}

function commandBar(page: Page) {
  return tripEditor(page).getByRole("textbox", { name: "Describe your Trip" });
}

function proposal(page: Page) {
  return tripEditor(page).getByRole("region", { name: "Trip proposal" });
}

function planThisTrip(page: Page) {
  return tripEditor(page).getByRole("button", { name: "Plan this Trip", exact: true });
}

/** Opens the app and switches its on-load editor to Describe mode. */
async function openDescribe(page: Page): Promise<void> {
  await openApp(page);
  await modeButton(page, "Describe").click();
  await expect(modeButton(page, "Describe")).toHaveAttribute("aria-pressed", "true");
  await expect(commandBar(page)).toBeVisible();
}

/** Types a description and presses Enter, waiting for the interpretation to answer. */
async function interpret(page: Page, text: string): Promise<void> {
  await commandBar(page).fill(text);
  const answered = page.waitForResponse((r) => r.url().endsWith("/api/trip/interpret"));
  await commandBar(page).press("Enter");
  await answered;
}

/** The proposal field's "From your text" marker. */
function fromText(page: Page, field: string) {
  return proposal(page).locator(`[data-proposal-field="${field}"] [data-from-text]`);
}

test("Flow 1 step 6: typing and pausing sends nothing; Enter sends exactly one interpretation", async ({
  page,
}) => {
  const bodies = await mockInterpret(page, TWO_ORIGINS);
  await openDescribe(page);
  const requests = countInterpretRequests(page);
  const bar = commandBar(page);

  await bar.pressSequentially("Woodridge to Denver", { delay: 40 });
  // Shift+Enter is a new line, not a send.
  await bar.press("Shift+Enter");
  await bar.pressSequentially("42000 lb at 8 AM", { delay: 40 });
  await expect(bar).toHaveValue("Woodridge to Denver\n42000 lb at 8 AM");
  await expect(tripEditor(page).getByText("36/500")).toBeVisible();
  // A round trip to the server after the typing stopped: nothing went out meanwhile.
  await page.evaluate(() => fetch("/api/health").then((r) => r.ok));
  expect(requests.count).toBe(0);
  await expect(proposal(page)).toHaveCount(0);
  await expect(
    tripEditor(page).getByText(
      "AI-assisted interpretation may send this text to Groq or Cloudflare. Do not include private shipment details.",
      { exact: true },
    ),
  ).toBeVisible();

  await bar.press("Enter");
  await expect(proposal(page)).toBeVisible();
  expect(requests.count).toBe(1);
  // The text, the time, the global units and the draft's Trip details.
  expect(bodies).toEqual([
    {
      text: "Woodridge to Denver\n42000 lb at 8 AM",
      now: "2026-12-03T13:30:00.000Z",
      units: "us",
      advanced: { interval_mi: 25, hos: true, hos_driven_h: 0, hos_since_break_h: 0 },
    },
  ]);
  // The prompt stays, and the proposal did not take focus.
  await expect(bar).toBeFocused();
  await expect(bar).toHaveValue("Woodridge to Denver\n42000 lb at 8 AM");
  await page.evaluate(() => fetch("/api/health").then((r) => r.ok));
  expect(requests.count).toBe(1);
});

test("Flow 1 step 7 and 8: Plan this Trip waits for one origin, then plans and shows the Routes", async ({
  page,
}) => {
  await mockInterpret(page, TWO_ORIGINS);
  await openDescribe(page);
  await interpret(page, "Woodridge to Denver, 42000 lb, 8 AM");

  const origins = proposal(page).getByRole("group", { name: "Which origin?" });
  await expect(origins.getByRole("radio")).toHaveCount(2);
  await expect(origins.getByRole("radio", { name: /Woodridge, IL.*United States/ })).toBeVisible();
  await expect(origins.getByRole("radio", { name: /Woodbridge, ON.*Canada/ })).toBeVisible();
  await expect(origins.getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(proposal(page).locator('[data-field-issue="origin"]')).toContainText(
    "Choose the origin",
  );
  await expect(planThisTrip(page)).toBeDisabled();

  // The text's values wear their marker; the origin waits.
  await expect(placeField(page, "destination")).toHaveValue("Denver, CO");
  await expect(fromText(page, "destination")).toBeVisible();
  await expect(fromText(page, "load_lb")).toBeVisible();
  await expect(tripEditor(page).getByLabel("Load weight", { exact: true })).toHaveValue("42,000");

  await origins.getByRole("radio", { name: /Woodridge, IL/ }).check();
  await expect(placeField(page, "origin")).toHaveValue("Woodridge, IL");
  await expect(proposal(page).locator("[data-field-issue]")).toHaveCount(0);
  await expect(planThisTrip(page)).toBeEnabled();
  // Choosing never plans.
  await expect(tripEditor(page)).toBeVisible();

  const plan = nextPlan(
    page,
    (r) =>
      r.origin.label === "Woodridge, IL" &&
      r.destination.label === "Denver, CO" &&
      r.departure_local === DEPARTURE &&
      r.load_lb === 42_000,
  );
  await planThisTrip(page).click();
  await plan;
  await expect(tripEditor(page)).toBeHidden();
  // Interim until 09's Waiting card: the Routes and the right card.
  await expect(routeSwitcher(page)).toHaveCount(3);
  await expect(page.getByRole("complementary", { name: "Recommended route" })).toBeVisible();
});

test("Flow 2 step 1: switching from Describe to Map and back keeps the draft", async ({ page }) => {
  await mockInterpret(page, TWO_ORIGINS);
  await openDescribe(page);
  await interpret(page, "Woodridge to Denver, 42000 lb, 8 AM");
  const origins = proposal(page).getByRole("group", { name: "Which origin?" });
  await origins.getByRole("radio", { name: /Woodridge, IL/ }).check();

  await modeButton(page, "Map").click();
  await expect(modeButton(page, "Map")).toHaveAttribute("aria-pressed", "true");
  await expect(commandBar(page)).toHaveCount(0);
  await expect(placeField(page, "origin")).toHaveValue("Woodridge, IL");
  await expect(placeField(page, "destination")).toHaveValue("Denver, CO");
  await expect(tripEditor(page).getByLabel("Load weight", { exact: true })).toHaveValue("42,000");

  await modeButton(page, "Describe").click();
  await expect(commandBar(page)).toHaveValue("Woodridge to Denver, 42000 lb, 8 AM");
  await expect(origins.getByRole("radio", { name: /Woodridge, IL/ })).toBeChecked();
  await expect(fromText(page, "origin")).toBeVisible();
  await expect(fromText(page, "load_lb")).toBeVisible();
  await expect(planThisTrip(page)).toBeEnabled();

  // Edit on Map opens Map mode on the proposal; Prompt again comes back to the text.
  await tripEditor(page).getByRole("button", { name: "Edit on Map" }).click();
  await expect(modeButton(page, "Map")).toHaveAttribute("aria-pressed", "true");
  await expect(placeField(page, "origin")).toHaveValue("Woodridge, IL");
  await modeButton(page, "Describe").click();
  await tripEditor(page).getByRole("button", { name: "Prompt again" }).click();
  await expect(commandBar(page)).toBeFocused();
  await expect(commandBar(page)).toHaveValue("Woodridge to Denver, 42000 lb, 8 AM");
  await expect(placeField(page, "origin")).toHaveValue("Woodridge, IL");
});

test("Flow 4 step 8: Reset leaves the planner open in Describe with no Trip plan and no Share Trip", async ({
  page,
}) => {
  await openApp(page);
  await planWoodridgeDenver(page);
  await expect(routeSwitcher(page)).toHaveCount(3);

  await page.getByRole("region", { name: "Trip" }).getByRole("button", { name: "Reset" }).click();
  await expect(tripEditor(page)).toBeVisible();
  await expect(modeButton(page, "Describe")).toHaveAttribute("aria-pressed", "true");
  await expect(commandBar(page)).toHaveValue("");
  await expect(commandBar(page)).toBeFocused();
  await expect(proposal(page)).toHaveCount(0);
  await expect(planThisTrip(page)).toBeDisabled();
  await expect(routeSwitcher(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Share Trip" })).toHaveCount(0);
});

test("with no AI keys, the rule reader answers: AI unavailable and Try Interpret again", async ({
  page,
}) => {
  await openDescribe(page);
  const requests = countInterpretRequests(page);
  await interpret(page, "Woodridge to Denver, 42000 lb");
  await expect(proposal(page).getByText("AI unavailable.")).toBeVisible();
  await expect(fromText(page, "load_lb")).toBeVisible();
  // The fixture geocoder knows no Denver: it is named, and planning waits.
  await expect(proposal(page).locator('[data-field-issue="destination"]')).toBeVisible();
  await expect(planThisTrip(page)).toBeDisabled();
  expect(requests.count).toBe(1);

  const again = page.waitForResponse((r) => r.url().endsWith("/api/trip/interpret"));
  await proposal(page).getByRole("button", { name: "Try Interpret again" }).click();
  await again;
  expect(requests.count).toBe(2);
  await expect(commandBar(page)).toHaveValue("Woodridge to Denver, 42000 lb");
});

test("a 429 shows its retry time under the command bar and keeps the prompt", async ({ page }) => {
  await mockInterpret(page, (route) =>
    route.fulfill({
      status: 429,
      headers: { "Retry-After": "42" },
      json: {
        code: "rate_limited",
        message: "Too many Trip interpretations from this address. Try again in 42 seconds.",
        field: null,
        retry_after_s: 42,
      },
    }),
  );
  await openDescribe(page);
  await interpret(page, "Woodridge to Denver");
  await expect(tripEditor(page).getByRole("alert")).toContainText("Try again in 42 seconds.");
  await expect(commandBar(page)).toHaveValue("Woodridge to Denver");
  await expect(proposal(page)).toHaveCount(0);
});

test("Edit Trip opens Map mode; in Describe a new prompt changes only what it mentions, and Cancel restores the Trip plan", async ({
  page,
}) => {
  await mockInterpret(page, LOAD_ONLY);
  await openApp(page);
  await planWoodridgeDenver(page);
  await expect(routeSwitcher(page)).toHaveCount(3);

  await editTrip(page);
  await expect(modeButton(page, "Map")).toHaveAttribute("aria-pressed", "true");
  await modeButton(page, "Describe").click();
  // The submitted Trip, an empty command bar and no marks; the action re-plans.
  await expect(commandBar(page)).toHaveValue("");
  await expect(placeField(page, "origin")).toHaveValue("Woodridge, IL");
  await expect(proposal(page).locator("[data-from-text]")).toHaveCount(0);
  const replan = tripEditor(page).getByRole("button", { name: "Re-plan Trip", exact: true });
  await expect(replan).toBeEnabled();

  await interpret(page, "30000 lb");
  await expect(tripEditor(page).getByLabel("Load weight", { exact: true })).toHaveValue("30,000");
  await expect(fromText(page, "load_lb")).toBeVisible();
  await expect(fromText(page, "origin")).toHaveCount(0);
  await expect(placeField(page, "origin")).toHaveValue("Woodridge, IL");
  await expect(placeField(page, "destination")).toHaveValue("Denver, CO");

  // Cancel: the Trip and its Trip plan from before the editor opened.
  await cancelEditor(page);
  await expect(routeSwitcher(page)).toHaveCount(3);
  await expect(page.getByRole("region", { name: "Trip" })).toContainText("42,000");

  // Again, and this time Re-plan Trip: only the Load weight changed.
  await editTrip(page);
  await modeButton(page, "Describe").click();
  await interpret(page, "30000 lb");
  const plan = nextPlan(
    page,
    (r) =>
      r.load_lb === 30_000 &&
      r.origin.label === "Woodridge, IL" &&
      r.destination.label === "Denver, CO",
  );
  await replan.click();
  await plan;
  await expect(tripEditor(page)).toBeHidden();
  await expect(routeSwitcher(page)).toHaveCount(3);
});

test("Recent trips in Describe fills the proposal and never plans", async ({ page }) => {
  await openApp(page);
  await planWoodridgeDenver(page);
  await page.getByRole("region", { name: "Trip" }).getByRole("button", { name: "Reset" }).click();
  await expect(commandBar(page)).toBeVisible();

  const plans: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/plan")) plans.push(r.method());
  });
  await tripEditor(page).getByRole("button", { name: "Recent trips" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Woodridge, IL → Denver, CO/ })
    .click();
  await expect(proposal(page)).toBeVisible();
  await expect(placeField(page, "destination")).toHaveValue("Denver, CO");
  // Destination suggestions belong to Map mode.
  await expect(
    tripEditor(page).getByRole("region", { name: "Suggested destinations" }),
  ).toHaveCount(0);
  await expect(planThisTrip(page)).toBeEnabled();
  expect(plans).toEqual([]);
  // Cancel keeps the Reset state: still no Trip plan.
  await cancelEditor(page);
  await expect(routeSwitcher(page)).toHaveCount(0);
  expect(plans).toEqual([]);
});
