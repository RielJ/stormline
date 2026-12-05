import { expect, test, type Page } from "@playwright/test";

import { openApp, routeSwitcher, tripEditor } from "./support/app";
import {
  DEMO_REPLAY_FILES,
  FIRST_DEMO,
  recordBackendRequests,
  recordReplayFetches,
} from "./support/demo";

const DEMO_ROUTES = FIRST_DEMO.plan.routes.length;

// @cross-browser tests drive controls by keyboard: Playwright WebKit on macOS 26 sends mouse
// clicks to the wrong place.

function banner(page: Page) {
  return page.getByRole("status").filter({ hasText: "Demo Trip · Recorded forecast" });
}

function tripCard(page: Page) {
  return page.getByRole("region", { name: "Trip" });
}

function stormlineMark(page: Page) {
  return page.getByRole("button", { name: "Stormline, return to landing" });
}

/** A button by name, also when it is hidden or inert: for "never shows" checks. */
function anyButton(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true, includeHidden: true });
}

/** From the landing: Demo Trips, then Run demo on Woodridge → Denver (the first preset). */
async function runDemo(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Demo Trips", exact: true }).press("Enter");
  await page
    .getByRole("dialog", { name: "Demo Trips" })
    .getByRole("button", { name: "Run demo" })
    .first()
    .press("Enter");
}

/** Opens the landing and runs the Woodridge → Denver demo to its Trip plan. */
async function openDemo(page: Page): Promise<void> {
  await openApp(page, { enter: "landing" });
  await runDemo(page);
  await expect(banner(page)).toBeVisible();
  await expect(routeSwitcher(page)).toHaveCount(DEMO_ROUTES);
}

test.describe("demo session", () => {
  test(
    "Flow 1 step 10 a demo replays its recording behind the Waiting card, with no API call",
    { tag: "@cross-browser" },
    async ({ page }) => {
      let release = () => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route(DEMO_REPLAY_FILES, async (route) => {
        await held;
        await route.continue();
      });
      await openApp(page, { enter: "landing" });
      const backend = recordBackendRequests(page);
      const replays = recordReplayFetches(page);
      await runDemo(page);

      // Held: the recording is loading; nothing of its Trip plan shows yet.
      await expect.poll(() => replays).toEqual(["/demo-replays/woodridge-denver.json"]);
      await expect(
        page.getByRole("status").filter({ hasText: "Preparing your Trip plan…" }),
      ).toBeVisible();
      await expect(routeSwitcher(page)).toHaveCount(0);
      await expect(banner(page)).toHaveCount(0);
      await expect(stormlineMark(page)).toHaveCount(0);

      release();
      await expect(banner(page)).toBeVisible();
      await expect(routeSwitcher(page)).toHaveCount(DEMO_ROUTES);
      await expect(stormlineMark(page)).toBeVisible();
      // The Heatmap came with the recording: no plan, Heatmap or weather request at all.
      await expect(page.getByRole("button", { name: "Play all" })).toBeEnabled();
      expect(backend).toEqual([]);
      expect(replays).toHaveLength(1);
    },
  );

  test("a demo is read-only: no editor, Edit Trip, Re-plan, Share Trip or Update forecast", async ({
    page,
  }) => {
    await openDemo(page);
    await expect(anyButton(page, "Edit Trip")).toHaveCount(0);
    for (const name of ["Re-plan Trip", "Plan another Trip", "Update forecast", "Share Trip"]) {
      await expect(anyButton(page, name)).toHaveCount(0);
    }
    await expect(tripCard(page).getByRole("button", { name: "Plan your own Trip" })).toBeVisible();
    await expect(tripCard(page).getByRole("button", { name: "Choose another demo" })).toBeVisible();

    // The read-only Trip card has no editor opener, and `/` opens nothing.
    await expect(tripCard(page).getByRole("button", { name: /Open the Trip editor/ })).toHaveCount(
      0,
    );
    await page.locator("body").press("/");
    await expect(tripEditor(page)).toHaveCount(0);

    // The Routes stay interactive.
    await routeSwitcher(page).nth(1).press("Enter");
    await expect(routeSwitcher(page).nth(1)).toHaveAttribute("aria-selected", "true");
    await expect(banner(page)).toBeVisible();
  });

  test("a recording that fails to load offers Retry but no Edit Trip or place changes", async ({
    page,
  }) => {
    let fail = true;
    await page.route(DEMO_REPLAY_FILES, (route) =>
      fail ? route.fulfill({ status: 503, body: "" }) : route.continue(),
    );
    await openApp(page, { enter: "landing" });
    await runDemo(page);

    const error = page.getByTestId("plan-error");
    await expect(error).toContainText("Cannot reach the server");
    await expect(error.getByRole("button", { name: "Retry" })).toBeVisible();
    // The editor never opens in a demo, so the card offers nothing that would open it.
    await expect(anyButton(page, "Edit Trip")).toHaveCount(0);

    // Retry still plans the demo Trip.
    fail = false;
    await error.getByRole("button", { name: "Retry" }).press("Enter");
    await expect(banner(page)).toBeVisible();
    await expect(routeSwitcher(page)).toHaveCount(DEMO_ROUTES);
    await expect(error).toHaveCount(0);
  });

  test("Plan your own Trip ends the demo and opens an empty editor in Describe", async ({
    page,
  }) => {
    await openDemo(page);
    await tripCard(page).getByRole("button", { name: "Plan your own Trip" }).press("Enter");

    const editor = tripEditor(page);
    await expect(editor).toBeVisible();
    await expect(editor.getByRole("textbox", { name: "Describe your Trip" })).toBeFocused();
    await expect(banner(page)).toHaveCount(0);
    expect(new URL(page.url()).search).toBe("");

    // The demo never entered Recent trips.
    await editor.getByRole("button", { name: "Recent trips" }).click();
    await expect(page.locator("[data-slot=popover-content]")).toContainText("No recent trips yet");
    await page.keyboard.press("Escape");

    // With the demo's Trip plan gone, Cancel goes back to the landing.
    await editor.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
    await expect(page.getByRole("button", { name: "Plan a Trip", exact: true })).toBeVisible();
    await expect(routeSwitcher(page)).toHaveCount(0);
  });

  test("Choose another demo ends the demo and goes back to the four-preset chooser", async ({
    page,
  }) => {
    await openDemo(page);
    await tripCard(page).getByRole("button", { name: "Choose another demo" }).press("Enter");

    const chooser = page.getByRole("dialog", { name: "Demo Trips" });
    await expect(chooser).toBeVisible();
    await expect(chooser.getByRole("button", { name: "Run demo" })).toHaveCount(4);
    await expect(page.getByTestId("landing-hero")).toBeVisible();
    await expect(banner(page)).toHaveCount(0);
    await expect(tripCard(page)).toHaveCount(0);
    expect(new URL(page.url()).search).toBe("");
  });

  test("a demo adds no Recent trips entry", async ({ page }) => {
    await openDemo(page);
    const stored = await page.evaluate(() => JSON.stringify(window.localStorage));
    expect(stored).not.toContain("Denver");
  });
});
