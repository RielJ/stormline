import { expect, test } from "@playwright/test";

import type { PlanRequest } from "@/shared/api/types";

import { openApp, placeField, searchPlace, tripEditor } from "./support/app";

test("an origin with no destination offers a short, a medium and a long haul, and one fills the Trip", async ({
  page,
}) => {
  await page.route("**/api/geocode/suggest?*", (route) =>
    route.fulfill({
      json: [{ label: "Woodridge, IL", lat: 41.747, lon: -88.0503, country: "US" }],
    }),
  );
  await openApp(page);
  const planRequests: PlanRequest[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/plan") && r.method() === "POST") {
      planRequests.push(r.postDataJSON() as PlanRequest);
    }
  });

  // The Trip editor opens on load with no Trip.
  const editor = tripEditor(page);
  const suggestions = editor.getByRole("region", { name: "Suggested destinations" });
  await expect(editor).toBeVisible();
  await expect(suggestions).toHaveCount(0);

  // Set the origin from a place search.
  await searchPlace(page, "origin", "Woodridge");
  await page.getByRole("option", { name: /Woodridge, IL/ }).click();
  await expect(placeField(page, "origin")).toHaveValue(/Woodridge, IL/);

  // From here until Plan Trip, no planning or place-lookup request (plan, search, reverse).
  const lookups: string[] = [];
  page.on("request", (r) => {
    const { pathname } = new URL(r.url());
    if (
      pathname === "/api/plan" ||
      pathname === "/api/geocode/suggest" ||
      pathname === "/api/geocode/reverse"
    ) {
      lookups.push(`${r.method()} ${pathname}`);
    }
  });

  const buttons = suggestions.getByRole("button");
  await expect(buttons).toHaveCount(3);
  await expect(buttons.nth(0)).toHaveText(/St\. Louis, MO\s*Short · about 290 mi/);
  await expect(buttons.nth(1)).toHaveText(/Buffalo, NY\s*Medium · about 570 mi/);
  await expect(buttons.nth(2)).toHaveText(/Houston, TX\s*Long · about 1,110 mi/);

  // With a load weight in, choosing a hub fills the destination but does not plan.
  const loadWeight = editor.getByLabel("Load weight", { exact: true });
  await loadWeight.fill("30,000");
  await loadWeight.press("Enter");
  await buttons.nth(2).click();
  await expect(placeField(page, "destination")).toHaveValue(/Houston, TX/);
  await expect(suggestions).toHaveCount(0);
  // The editor stays open: choosing never plans.
  await expect(editor).toBeVisible();
  expect(planRequests).toHaveLength(0);
  expect(lookups).toEqual([]);

  // Plan Trip (in the editor's footer) plans the Trip to it and closes the editor.
  const planned = page.waitForRequest(
    (r) => r.url().endsWith("/api/plan") && r.method() === "POST",
  );
  await editor.getByRole("button", { name: "Plan Trip", exact: true }).click();
  await expect(editor).toBeHidden();
  const body = (await planned).postDataJSON() as PlanRequest;
  expect(body.origin.label).toBe("Woodridge, IL");
  expect(body.destination.label).toBe("Houston, TX");
  expect(planRequests).toHaveLength(1);
});
