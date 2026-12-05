import { expect, test } from "@playwright/test";

import {
  cancelEditor,
  openApp,
  placeField,
  routeSwitcher,
  runWoodridgeDenver,
  tripEditor,
} from "./support/app";

test("Reset clears a planned Trip back to the empty start", async ({ page }) => {
  await openApp(page);
  const trip = page.getByRole("region", { name: "Trip" });
  // Nothing to reset on the empty planner.
  await cancelEditor(page);
  await expect(trip.getByRole("button", { name: "Reset" })).toHaveCount(0);

  await runWoodridgeDenver(page);
  await expect(routeSwitcher(page)).toHaveCount(3);
  expect(new URL(page.url()).search).toContain("from=");

  await trip.getByRole("button", { name: "Reset" }).click();

  await expect(routeSwitcher(page)).toHaveCount(0);
  // The Trip editor opens empty in Describe mode, on the command bar, with no proposal.
  const editor = tripEditor(page);
  await expect(editor).toBeVisible();
  await expect(
    editor
      .getByRole("group", { name: "Editor mode" })
      .getByRole("button", { name: "Describe", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  const prompt = editor.getByRole("textbox", { name: "Describe your Trip" });
  await expect(prompt).toHaveValue("");
  await expect(prompt).toBeFocused();
  await expect(editor.getByRole("region", { name: "Trip proposal" })).toHaveCount(0);
  await expect(editor.getByRole("button", { name: "Plan this Trip", exact: true })).toBeDisabled();
  expect(new URL(page.url()).search).toBe("");

  // Map mode holds the same empty draft.
  await editor
    .getByRole("group", { name: "Editor mode" })
    .getByRole("button", { name: "Map", exact: true })
    .click();
  await expect(placeField(page, "origin")).toHaveValue("");
  await expect(placeField(page, "destination")).toHaveValue("");
  await expect(editor.getByLabel("Load weight", { exact: true })).toHaveValue("");
  await expect(editor.getByRole("button", { name: "Plan Trip", exact: true })).toBeDisabled();

  // Cancel closes to the empty planner: there was no Trip plan before the editor opened.
  await cancelEditor(page);
  await expect(page.getByTestId("no-trip-yet")).toBeVisible();
  await expect(trip.getByRole("button", { name: "Reset" })).toHaveCount(0);
});
