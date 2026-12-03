import { expect, test, type Page } from "@playwright/test";

import { openApp, planWoodridgeDenver } from "./support/app";

/** The floating Trip card (left) and Recommendation card (right). */
function cards(page: Page) {
  return {
    trip: page.getByRole("region", { name: "Trip" }),
    reco: page.getByRole("complementary", { name: "Recommended route" }),
  };
}

/**
 * The cards finish hiding when the 360 ms slide's `visibility` step lands, which needs a
 * rendered frame; under software WebGL and a loaded machine frames take seconds.
 */
const SLIDE_DONE = { timeout: 15_000 };

/** The status pill shown while a playback runs. */
function statusPill(page: Page) {
  return page.getByTestId("playback-pill");
}

test("Seam 1: Drive of a selected Route hides both cards behind the status pill; Esc brings them back", async ({
  page,
}) => {
  await openApp(page);
  await planWoodridgeDenver(page);
  const { trip, reco } = cards(page);
  await expect(trip).toBeVisible();
  await expect(reco).toBeVisible();
  await expect(statusPill(page)).toHaveCount(0);

  // Select Route B in the Recommendation card: Drive follows the selection.
  await reco.getByRole("button", { name: /^Route B\b/ }).click();
  await page.getByRole("button", { name: "Drive Route B" }).click();

  await expect(statusPill(page)).toContainText("Driving Route B");
  await expect(statusPill(page).getByRole("button", { name: "Exit playback" })).toBeVisible();
  await expect(page.getByTestId("drive-bubble")).toBeVisible();
  await expect(trip).toBeHidden(SLIDE_DONE);
  await expect(reco).toBeHidden(SLIDE_DONE);

  await page.keyboard.press("Escape");
  await expect(statusPill(page)).toHaveCount(0, { timeout: 15_000 });
  await expect(trip).toBeVisible();
  await expect(reco).toBeVisible();
  // The selection survives the session.
  await expect(page.getByRole("button", { name: "Drive Route B" })).toBeVisible();
});

test("Seam 1: Play all hides both cards behind the status pill; ✕ brings them back", async ({
  page,
}) => {
  await openApp(page);
  const plan = await planWoodridgeDenver(page);
  const { trip, reco } = cards(page);
  await expect(reco).toBeVisible();

  await page.getByRole("button", { name: "Play all" }).click();
  await expect(statusPill(page)).toContainText(`Playing all ${plan.routes.length} routes`);
  await expect(trip).toBeHidden(SLIDE_DONE);
  await expect(reco).toBeHidden(SLIDE_DONE);

  await statusPill(page).getByRole("button", { name: "Exit playback" }).click();
  await expect(statusPill(page)).toHaveCount(0, { timeout: 15_000 });
  await expect(trip).toBeVisible();
  await expect(reco).toBeVisible();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("Seam 2: the cards are one bottom sheet that hides during playback and returns", async ({
    page,
  }) => {
    await openApp(page);
    await planWoodridgeDenver(page);
    const sheet = page.getByTestId("phone-sheet");
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole("heading", { name: "Take Route A" })).toBeVisible();
    // No floating cards beside it.
    await expect(page.getByTestId("trip-card")).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Route timeline" })).toBeVisible();

    // The handle cycles the snaps from the keyboard: half → full.
    const handle = sheet.getByRole("button", { name: /^Resize sheet/ });
    await expect(sheet).toHaveAttribute("data-snap", "half");
    await handle.focus();
    await page.keyboard.press("Enter");
    await expect(sheet).toHaveAttribute("data-snap", "full");

    await page.getByRole("button", { name: "Play all" }).click();
    await expect(statusPill(page)).toBeVisible();
    await expect(sheet).toBeHidden(SLIDE_DONE);

    await statusPill(page).getByRole("button", { name: "Exit playback" }).click();
    await expect(statusPill(page)).toHaveCount(0, { timeout: 15_000 });
    await expect(sheet).toBeVisible();
    await expect(sheet).toHaveAttribute("data-snap", "full");
  });
});
