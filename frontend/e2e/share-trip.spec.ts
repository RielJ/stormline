import { expect, test, type Page } from "@playwright/test";

import type { PlanRequest } from "@/shared/api/types";
import { shareUrl } from "@/features/share-trip/share-url";
import { recordRequests } from "./support/ambient";
import { nextPlan, openApp, routeSwitcher, tripEditor } from "./support/app";

function shareButton(page: Page) {
  return page.getByRole("button", { name: "Share Trip", exact: true, includeHidden: true });
}

/**
 * From the open empty editor: Cancel, then the Woodridge → Denver preset by keyboard. It
 * resolves once the Trip plan and its Heatmap have arrived, with the submitted request.
 */
async function planWoodridgeDenver(page: Page): Promise<PlanRequest> {
  await tripEditor(page).getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(tripEditor(page)).toBeHidden();
  const sent = page.waitForRequest(
    (r) => new URL(r.url()).pathname === "/api/plan" && r.method() === "POST",
  );
  const planned = nextPlan(page);
  const heatmap = page.waitForResponse((r) =>
    new URL(r.url()).pathname.startsWith("/api/heatmap/"),
  );
  await page.getByRole("button", { name: /Woodridge, IL → Denver, CO/ }).press("Enter");
  const [request] = await Promise.all([sent, planned, heatmap]);
  await expect(routeSwitcher(page)).toHaveCount(3);
  return request.postDataJSON();
}

/** From the landing: Plan a Trip by keyboard, then wait for Describe. */
async function planATrip(page: Page): Promise<void> {
  await openApp(page, { enter: "landing" });
  await page.getByRole("button", { name: "Plan a Trip", exact: true }).press("Enter");
  await expect(tripEditor(page)).toBeVisible();
}

test.describe("Share Trip", () => {
  test("Flow 4 step 2 without Web Share, Share Trip copies the canonical link and says so", async ({
    page,
    context,
    browserName,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, "share", {
        value: undefined,
        configurable: true,
      });
    });
    if (browserName === "chromium") {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    } else {
      // Firefox and WebKit have no clipboard permission to grant here.
      await page.addInitScript(() => {
        let copied = "";
        const clipboard = {
          writeText: async (text: string) => {
            copied = text;
          },
          readText: async () => copied,
        };
        Object.defineProperty(Navigator.prototype, "clipboard", {
          get: () => clipboard,
          configurable: true,
        });
      });
    }
    await planATrip(page);
    const request = await planWoodridgeDenver(page);

    await expect(page.getByText("Anyone with the link can see this Trip's inputs.")).toBeVisible();
    const requests = recordRequests(page);
    await shareButton(page).press("Enter");

    await expect(page.getByRole("status").filter({ hasText: "Trip link copied." })).toHaveCount(1);
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    const location = new URL(page.url());
    expect(copied).toBe(shareUrl({ request, location }));
    expect(new URL(copied).searchParams.get("from")).toBe("Woodridge, IL");
    expect(new URL(copied).searchParams.get("load")).toBe("42000");
    expect(requests.unexpected()).toEqual([]);
  });

  test("no Share Trip while editing, during a demo, or after a failure", async ({ page }) => {
    await planATrip(page);
    // Editing an empty Trip: nothing to share.
    await expect(shareButton(page)).toHaveCount(0);
    await planWoodridgeDenver(page);
    await expect(shareButton(page)).toBeVisible();

    // Editing the planned Trip hides it until the editor closes.
    await page
      .getByRole("region", { name: "Trip" })
      .getByRole("button", { name: "Edit Trip" })
      .press("Enter");
    await expect(tripEditor(page)).toBeVisible();
    await expect(shareButton(page)).toHaveCount(0);
    await tripEditor(page).getByRole("button", { name: "Cancel", exact: true }).press("Enter");
    await expect(shareButton(page)).toBeVisible();

    // A failed plan hides it.
    await page.route("**/api/plan", (route) =>
      route.fulfill({ status: 502, json: { code: "no_route", message: "No route." } }),
    );
    const editor = tripEditor(page);
    await page
      .getByRole("region", { name: "Trip" })
      .getByRole("button", { name: "Edit Trip" })
      .press("Enter");
    const load = editor.getByLabel("Load weight", { exact: true });
    await load.fill("30,000");
    await load.press("Enter");
    await editor.getByRole("button", { name: "Re-plan Trip", exact: true }).press("Enter");
    await expect(page.getByTestId("plan-error")).toBeVisible();
    await expect(shareButton(page)).toHaveCount(0);
  });

  test("a demo has no Share Trip", async ({ page }) => {
    await openApp(page, { enter: "landing" });
    await page.getByRole("button", { name: "Demo Trips", exact: true }).press("Enter");
    const planned = nextPlan(page);
    await page
      .getByRole("dialog", { name: "Demo Trips" })
      .getByRole("button", { name: "Run demo" })
      .first()
      .press("Enter");
    await planned;
    await expect(routeSwitcher(page)).toHaveCount(3);
    await expect(page.getByRole("status").filter({ hasText: "Demo Trip" })).toBeVisible();
    await expect(shareButton(page)).toHaveCount(0);
    await expect(page.getByText("Anyone with the link")).toHaveCount(0);
  });
});
