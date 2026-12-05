import { expect, test } from "@playwright/test";

import { openApp, planWoodridgeDenver } from "./support/app";
import { checkpointCard, milepost } from "./support/routes";

test("Seam 4: the anchored Checkpoint card opens from Worst checkpoint, steps with Previous or Next, shows its hour on the timeline, and Esc returns focus", async ({
  page,
}) => {
  await openApp(page);
  const plan = await planWoodridgeDenver(page);
  const route = plan.routes.find((r) => r.id === plan.recommendation.route_id);
  if (!route) throw new Error("no Recommended route");

  const worst = page.getByRole("button", { name: /Worst checkpoint/ });
  await worst.press("Enter");
  const card = checkpointCard(page);
  await expect(card).toBeVisible();
  // The card shows the Checkpoint the button names, and focus moves into it.
  const mile = (await worst.textContent())?.match(/mile ([\d,]+)/)?.[1];
  expect(mile).toBeTruthy();
  await expect(card).toContainText(`mile ${mile}`);
  await expect(card).toBeFocused();
  const position = card.getByText(/^Checkpoint \d+ of \d+$/);
  const [, at, of] = (await position.textContent())?.match(/(\d+) of (\d+)/) ?? [];
  const from = Number(at);

  // Step along the Route by keyboard: Next, or Previous from the last Checkpoint.
  const forward = from < Number(of);
  await card.getByRole("button", { name: forward ? "Next" : "Previous" }).press("Enter");
  const k = forward ? from + 1 : from - 1;
  await expect(position).toHaveText(`Checkpoint ${k} of ${of}`);
  const checkpoint = route.checkpoints[k - 1];
  const departs = route.checkpoints[0];
  if (!checkpoint || !departs) throw new Error("no Checkpoint");
  await expect(card).toHaveAccessibleName(
    new RegExp(`^Checkpoint · ${milepost(checkpoint.distance_mi)} ·`),
  );

  // "Show this hour" moves the slider to the whole hour of that Checkpoint's ETA.
  const hours = (Date.parse(checkpoint.eta_utc) - Date.parse(departs.eta_utc)) / 3_600_000;
  await card.getByRole("button", { name: "Show this hour on the timeline" }).press("Enter");
  await expect(page.getByRole("slider")).toHaveAttribute(
    "aria-valuenow",
    String(Math.floor(Math.min(48, hours))),
  );

  await page.keyboard.press("Escape");
  await expect(card).toBeHidden();
  await expect(worst).toBeFocused();
});
