import { expect, test, type Page } from "@playwright/test";

import { openApp, planWoodridgeDenver, routeSwitcher } from "./support/app";

test.use({ reducedMotion: "no-preference" });

/** The Planned layout's side card regions: the Trip card (left) and the Route decision (right). */
function cards(page: Page) {
  return {
    trip: page.getByTestId("planned-left"),
    reco: page.getByTestId("planned-right"),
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
  await routeSwitcher(page).nth(1).click();
  await page.getByRole("button", { name: "Drive Route B" }).click();

  await expect(statusPill(page)).toContainText("Driving Route B");
  await expect(statusPill(page).getByRole("button", { name: "Exit playback" })).toBeVisible();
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
