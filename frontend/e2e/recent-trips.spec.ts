import { expect, test } from "@playwright/test";

import type { Page } from "@playwright/test";

import { DEMO_PRESETS } from "@/features/trip-form/demo-presets";
import { tripToSearch } from "@/features/trip-form/url-trip";
import {
  editTrip,
  nextPlan,
  openApp,
  openWoodridgeDenver,
  placeField,
  planWoodridgeDenver,
  routeSwitcher,
  tripEditor,
  WOODRIDGE_DENVER_PATH,
  formButton,
} from "./support/app";
import { forecastPill, updateForecastButton } from "./support/forecast-source";

/** Counts the POST /api/plan requests the page sends from now on. */
function countPlanRequests(page: Page): { readonly count: number } {
  const counter = { count: 0 };
  page.on("request", (r) => {
    if (r.url().endsWith("/api/plan") && r.method() === "POST") counter.count += 1;
  });
  return counter;
}

/** Counts the GET /api/heatmap/<plan_id> requests the page sends from now on. */
function countHeatmapRequests(page: Page): { readonly count: number } {
  const counter = { count: 0 };
  page.on("request", (r) => {
    if (new URL(r.url()).pathname.startsWith("/api/heatmap/")) counter.count += 1;
  });
  return counter;
}

/** How many Recorded Trips this browser saved, and how many have their Heatmap. */
function recordingCounts(page: Page): Promise<{ total: number; withHeatmap: number }> {
  return page.evaluate(
    () =>
      new Promise<{ total: number; withHeatmap: number }>((resolve) => {
        const open = indexedDB.open("stormline");
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains("trip-recordings")) {
            resolve({ total: 0, withHeatmap: 0 });
            return;
          }
          const all = db.transaction("trip-recordings").objectStore("trip-recordings").getAll();
          all.onsuccess = () => {
            const rows: { heatmap: unknown }[] = all.result;
            resolve({ total: rows.length, withHeatmap: rows.filter((r) => r.heatmap).length });
          };
        };
        open.onerror = () => resolve({ total: 0, withHeatmap: 0 });
      }),
  );
}

/** Waits until this browser saved a Recorded Trip with its Heatmap (features/recorded-trip). */
async function recordedWithHeatmap(page: Page): Promise<void> {
  await expect.poll(async () => (await recordingCounts(page)).withHeatmap).toBeGreaterThan(0);
}

/** The Chicago → Minneapolis Demo preset as a shared link, planned as a user Trip. */
function minneapolisPath(): string {
  const preset = DEMO_PRESETS.find((p) => p.id === "chicago-minneapolis");
  if (!preset) throw new Error("No Chicago → Minneapolis preset");
  return `/?${tripToSearch({
    origin: preset.origin,
    destination: preset.destination,
    departure_local: "2026-12-03T08:00",
    load_lb: preset.loadLb,
    interval_mi: 25,
    hos: true,
    hos_driven_h: 0,
    hos_since_break_h: 0,
  })}`;
}

/** Opens the open editor's Recent trips and returns its list. */
async function openRecentTrips(page: Page) {
  await tripEditor(page).getByRole("button", { name: "Recent trips" }).click();
  return page.locator("[data-slot=popover-content]").getByRole("region", { name: "Recent trips" });
}

/** From the landing: the editor's form, then its Recent trips. */
async function recentTripsFromLanding(page: Page) {
  await formButton(page).click();
  await expect(tripEditor(page)).toBeVisible();
  return openRecentTrips(page);
}

test("a planned Trip comes back from Recent trips after a reload", async ({ page }) => {
  await openApp(page);
  // A first visit has no history.
  await tripEditor(page).getByRole("button", { name: "Recent trips" }).click();
  await expect(page.locator("[data-slot=popover-content]")).toContainText("No recent trips yet");
  await page.keyboard.press("Escape");
  // The popover took that Escape; the editor stays.
  await expect(page.locator("[data-slot=popover-content]")).toHaveCount(0);
  await expect(tripEditor(page)).toBeVisible();

  await planWoodridgeDenver(page);
  await expect(routeSwitcher(page)).toHaveCount(3);
  await recordedWithHeatmap(page);

  // Kept in localStorage: still there after loading the bare page.
  await page.goto("/");
  const recent = await recentTripsFromLanding(page);
  const entry = recent.getByRole("button", { name: /^Woodridge, IL → Denver, CO/ });
  await expect(entry).toContainText("42,000 lb");
  // A planned Trip shows no status.
  await expect(entry.locator("[data-recent-trip-status]")).toHaveCount(0);

  // The entry only fills the draft; Plan this Trip plans it.
  const requests = countPlanRequests(page);
  const heatmaps = countHeatmapRequests(page);
  await entry.click();
  await expect(placeField(page, "destination")).toHaveValue(/Denver, CO/);
  expect(requests.count).toBe(0);

  // The same request replays the Recorded Trip this browser saved: no plan or Heatmap call.
  await tripEditor(page).getByRole("button", { name: "Plan Trip", exact: true }).click();
  await expect(routeSwitcher(page)).toHaveCount(3);
  await expect(page.getByText("Heatmap unavailable")).toHaveCount(0);
  expect(new URL(page.url()).searchParams.get("load")).toBe("42000");

  // A reload of the same Trip replays it too.
  await page.reload();
  await expect(routeSwitcher(page)).toHaveCount(3);
  expect(requests.count).toBe(0);
  expect(heatmaps.count).toBe(0);
});

test("a Recent trip keeps its past Departure time and plans as a Replay", async ({ page }) => {
  await openApp(page);
  // Planned a day before the recorded time (2026-12-03 07:30 Chicago), so its weather is past.
  const pastPath = WOODRIDGE_DENVER_PATH.replace(/depart=[^&]+/, "depart=2026-12-02T08%3A00");
  expect(pastPath).toContain("depart=2026-12-02T08%3A00");
  const first = nextPlan(page);
  await page.goto(pastPath);
  expect((await first).forecast.replay).toBe(true);
  // The recording is written after the plan arrives; leaving first would lose it.
  await expect.poll(async () => (await recordingCounts(page)).total).toBe(1);

  await page.goto("/");
  const recent = await recentTripsFromLanding(page);
  const entry = recent.getByRole("button", { name: /^Woodridge, IL → Denver, CO/ });
  // The list shows the saved Departure time, in the origin's zone.
  await expect(entry.locator("[data-recent-trip-departure]")).toContainText("Wed, Dec 2, 8:00 AM");
  await entry.click();
  // Picking it keeps that time; it is not moved to the next hour.
  await expect(tripEditor(page).getByLabel("Departure time")).toHaveValue("2026-12-02T08:00");

  // The same request replays this browser's recording of it: still past weather, no call.
  const requests = countPlanRequests(page);
  await tripEditor(page).getByRole("button", { name: "Plan Trip", exact: true }).click();
  await expect(routeSwitcher(page)).toHaveCount(3);
  expect(requests.count).toBe(0);
  const pill = forecastPill(page);
  await expect(pill).toContainText("Replay · past weather");
  await expect(updateForecastButton(page)).toHaveCount(0);
});

test("a failed Trip is kept as Failed, newest first, and Remove drops only that entry", async ({
  page,
}) => {
  await openWoodridgeDenver(page);
  await page.route("**/api/plan", (route) =>
    route.fulfill({
      status: 502,
      json: { code: "routing_failed", message: "TomTom routing failed (HTTP 500)." },
    }),
  );
  await page.goto(minneapolisPath());
  const error = page.getByTestId("plan-error");
  await expect(error).toBeVisible();

  await error.getByRole("button", { name: "Edit Trip" }).click();
  const recent = await openRecentTrips(page);
  const rows = recent.getByRole("listitem");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("Chicago, IL → Minneapolis, MN");
  await expect(rows.first().locator("[data-recent-trip-status=failed]")).toHaveText(/Failed/);
  await expect(rows.nth(1)).toContainText("Woodridge, IL → Denver, CO");

  // Remove takes one entry out and keeps the keyboard in the list.
  await recent
    .getByRole("button", { name: "Remove Chicago, IL → Minneapolis, MN from Recent trips" })
    .click();
  await expect(rows).toHaveCount(1);
  await expect(
    recent.getByRole("button", { name: "Remove Woodridge, IL → Denver, CO from Recent trips" }),
  ).toBeFocused();

  // The removal is stored.
  await page.unroute("**/api/plan");
  await page.goto("/");
  const after = await recentTripsFromLanding(page);
  await expect(after.getByRole("listitem")).toHaveCount(1);
  await expect(after).toContainText("Woodridge, IL → Denver, CO");
});

test("removing a Recent trip deletes the Trip plan this browser recorded for it", async ({
  page,
}) => {
  await openWoodridgeDenver(page);
  await recordedWithHeatmap(page);
  expect((await recordingCounts(page)).total).toBe(1);

  await page.goto("/");
  const recent = await recentTripsFromLanding(page);
  await recent
    .getByRole("button", { name: "Remove Woodridge, IL → Denver, CO from Recent trips" })
    .click();
  await expect.poll(async () => (await recordingCounts(page)).total).toBe(0);
});

test("a Trip left before its plan arrives is kept as Not finished", async ({ page }) => {
  await openApp(page);
  // The plan never answers, and loading another page leaves the submission unfinished.
  await page.route("**/api/plan", () => undefined);
  await page.goto(minneapolisPath());
  await expect(page.locator("main")).toHaveAttribute("data-reveal-phase", "waiting");
  await page.unroute("**/api/plan");

  await page.goto("/");
  const recent = await recentTripsFromLanding(page);
  await expect(
    recent.getByRole("listitem").first().locator("[data-recent-trip-status=unfinished]"),
  ).toHaveText(/Not finished/);
});

test("Clear empties Recent trips", async ({ page }) => {
  await openWoodridgeDenver(page);
  await page.goto("/");

  const recent = await recentTripsFromLanding(page);
  await expect(recent).toBeVisible();
  await recent.getByRole("button", { name: "Clear" }).click();
  await expect(page.locator("[data-slot=popover-content]")).toContainText("No recent trips yet");
  await page.goto("/");
  await formButton(page).click();
  await tripEditor(page).getByRole("button", { name: "Recent trips" }).click();
  await expect(page.locator("[data-slot=popover-content]")).toContainText("No recent trips yet");
});

test("after planning, the editor's Recent trips fills the draft with an earlier Trip", async ({
  page,
}) => {
  await openWoodridgeDenver(page);
  // The recording is written after the plan arrives; leaving first would lose it.
  await recordedWithHeatmap(page);
  const minneapolis = nextPlan(page, (r) => r.destination.label === "Minneapolis, MN");
  await page.goto(minneapolisPath());
  await minneapolis;

  const editor = await editTrip(page);
  const list = await openRecentTrips(page);
  const popover = page.locator("[data-slot=popover-content]");
  // Newest first.
  await expect(list.getByRole("listitem").first()).toContainText("Minneapolis");
  // The entry fills the draft with Denver and sends nothing; the URL keeps the committed Trip.
  const requests = countPlanRequests(page);
  await list.getByRole("button", { name: /^Woodridge, IL → Denver, CO/ }).click();
  await expect(popover).toHaveCount(0);
  await expect(placeField(page, "destination")).toHaveValue(/Denver, CO/);
  expect(new URL(page.url()).searchParams.get("to")).toBe("Minneapolis, MN");
  expect(requests.count).toBe(0);

  // Re-plan Trip plans it, replaying the Denver Trip this browser recorded: no plan call.
  await editor.getByRole("button", { name: "Re-plan Trip", exact: true }).click();
  await expect(editor).toBeHidden();
  await expect(routeSwitcher(page)).toHaveCount(3);
  expect(new URL(page.url()).searchParams.get("to")).toBe("Denver, CO");
  expect(requests.count).toBe(0);
});
