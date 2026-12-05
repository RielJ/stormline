import { expect, test } from "@playwright/test";

import { openApp, planWoodridgeDenver } from "./support/app";
import {
  ambientMap,
  expectAmbientCount,
  expectAmbientPockets,
  planWoodridgeDenverByKeyboard,
  recordRequests,
} from "./support/ambient";

// Under the project default (reduced motion): the layer still shows, but nothing moves.
test("Flow 6 step 3: the idle map shows still micro-trips and three to seven weather pockets under reduced motion", async ({
  page,
}) => {
  await openApp(page);
  const map = ambientMap(page);
  await expect(map).toHaveAttribute("data-ambient-trucks", "on");
  await expect(map).toHaveAttribute("data-ambient-motion", "still");
  await expectAmbientPockets(page, { min: 3, max: 7 });
});

test(
  "Flow 2 step 13: no weather pocket shows once the Trip plan's Heatmap has loaded",
  { tag: "@cross-browser" },
  async ({ page }) => {
    await openApp(page);
    await expectAmbientPockets(page, { min: 3, max: 7 });

    const heatmap = page.waitForResponse(
      (response) => response.url().includes("/api/heatmap/") && response.ok(),
    );
    await planWoodridgeDenverByKeyboard(page);
    await heatmap;
    await expectAmbientPockets(page, { min: 0, max: 0 });
  },
);

test.describe("with motion", () => {
  test.use({ reducedMotion: "no-preference" });

  test("the idle map drives up to twelve micro-trips through three to seven pockets, with no weather request", async ({
    page,
  }) => {
    const requests = recordRequests(page);
    await openApp(page);
    const map = ambientMap(page);
    await expect(map).toHaveAttribute("data-ambient-motion", "moving");
    await expect(map).toHaveAttribute("data-ambient-trucks", "on");
    await expectAmbientCount(page, { min: 1, max: 12 });
    await expectAmbientPockets(page, { min: 3, max: 7 });
    expect(requests.unexpected()).toEqual([]);
  });

  test("planning removes the layer; a static plan shows three or fewer; playback shows none", async ({
    page,
  }) => {
    await openApp(page);
    const map = ambientMap(page);
    await expect(map).toHaveAttribute("data-ambient-trucks", "on");

    // Hold the Trip plan so the planning state can be checked.
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/api/plan", async (route) => {
      await held;
      await route.continue();
    });
    const plan = planWoodridgeDenver(page);
    await expectAmbientCount(page, { min: 0, max: 0 });
    await expectAmbientPockets(page, { min: 0, max: 0 });
    await expect(map).not.toHaveAttribute("data-ambient-trucks", "on");
    release();
    await plan;

    // The static Trip plan: at most three, and never a pocket.
    await expectAmbientPockets(page, { min: 0, max: 0 });
    await expectAmbientCount(page, { min: 0, max: 3 });

    await page.getByRole("button", { name: "Play all" }).click();
    await expect(page.getByRole("button", { name: "Exit playback" })).toBeVisible();
    await expectAmbientCount(page, { min: 0, max: 0 });
    await expect(map).not.toHaveAttribute("data-ambient-trucks", "on");

    await page.getByRole("button", { name: "Exit playback" }).click();
    await expect(page.getByRole("button", { name: "Exit playback" })).toHaveCount(0, {
      timeout: 15_000,
    });
    await expectAmbientCount(page, { min: 0, max: 3 });
    await expectAmbientPockets(page, { min: 0, max: 0 });
  });
});
