import { expect, test, type ElementHandle, type Page } from "@playwright/test";

import { ambientMap } from "./support/ambient";
import { gotoWoodridgeDenver, nextPlan, openApp, routeSwitcher, tripEditor } from "./support/app";

// The tests mostly drive controls by keyboard. The Stormline mark sits outside the editor's
// focus trap, so while the editor is open it gets a DOM click instead.

function hero(page: Page) {
  return page.getByTestId("landing-hero");
}

function stormlineMark(page: Page) {
  return page.getByRole("button", { name: "Stormline, return to landing" });
}

function commandBar(page: Page) {
  return tripEditor(page).getByRole("textbox", { name: "Describe your Trip" });
}

/** The map's canvas: one node for the page's whole life. */
function mapCanvas(page: Page) {
  return page.locator("canvas.maplibregl-canvas");
}

async function isSameNode(page: Page, handle: ElementHandle): Promise<boolean> {
  return page.evaluate(
    (kept) => kept.isConnected && kept === document.querySelector("canvas.maplibregl-canvas"),
    handle,
  );
}

/** Counts the POST /api/plan requests the page sends from now on. */
function countPlanRequests(page: Page): { readonly count: number } {
  const counter = { count: 0 };
  page.on("request", (r) => {
    if (new URL(r.url()).pathname === "/api/plan" && r.method() === "POST") counter.count += 1;
  });
  return counter;
}

/** Opens the Woodridge → Denver shared link, which plans that Trip. */
async function planWoodridgeDenverByKeyboard(page: Page): Promise<void> {
  const planned = nextPlan(page);
  await gotoWoodridgeDenver(page);
  await planned;
  await expect(routeSwitcher(page)).toHaveCount(3);
}

/** Replaces Web Share and the clipboard, so a share copies into `window.__copied`. */
async function stubClipboard(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "share", { value: undefined, configurable: true });
    const clipboard = {
      writeText: async (text: string) => {
        Object.assign(window, { __copied: text });
      },
    };
    Object.defineProperty(Navigator.prototype, "clipboard", {
      get: () => clipboard,
      configurable: true,
    });
  });
}

/** Records into `window.__heroMounted` whether the landing hero ever entered the DOM. */
async function watchForHero(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.assign(window, { __heroMounted: false });
    new MutationObserver(() => {
      if (document.querySelector('[data-testid="landing-hero"]')) {
        Object.assign(window, { __heroMounted: true });
      }
    }).observe(document, { childList: true, subtree: true });
  });
}

/** From the landing: Plan a Trip by keyboard, then wait for Describe. */
async function planATrip(page: Page): Promise<void> {
  await openApp(page, { enter: "landing" });
  await page.getByRole("button", { name: "Plan a Trip", exact: true }).press("Enter");
  await expect(tripEditor(page)).toBeVisible();
}

test.describe("one canvas from the landing to the planner", () => {
  test("Flow 1 step 4 Plan a Trip keeps the same map, with micro-trips moving", async ({
    page,
  }) => {
    await openApp(page, { enter: "landing" });
    await expect(hero(page)).toBeVisible();
    await expect(ambientMap(page)).toHaveAttribute("data-ambient-trucks", "on");
    const canvas = await mapCanvas(page).elementHandle();
    if (!canvas) throw new Error("The map has no canvas");

    await page.getByRole("button", { name: "Plan a Trip", exact: true }).press("Enter");
    await expect(tripEditor(page)).toBeVisible();
    await expect(hero(page)).toHaveCount(0);

    expect(await isSameNode(page, canvas)).toBe(true);
    await expect(mapCanvas(page)).toHaveCount(1);
    await expect(ambientMap(page)).toHaveAttribute("data-ambient-trucks", "on");
  });

  test("Flow 1 step 5 Plan a Trip opens Describe with focus in the command bar, under the Stormline mark", async ({
    page,
  }) => {
    await openApp(page, { enter: "landing" });
    await expect(stormlineMark(page)).toHaveCount(0);
    const canvas = await mapCanvas(page).elementHandle();
    if (!canvas) throw new Error("The map has no canvas");

    await page.getByRole("button", { name: "Plan a Trip", exact: true }).press("Enter");
    const editor = tripEditor(page);
    await expect(editor).toBeVisible();
    await expect(
      editor.getByRole("group", { name: "Editor mode" }).getByRole("button", { name: "Describe" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(commandBar(page)).toBeFocused();
    await expect(stormlineMark(page)).toBeVisible();
    expect(await isSameNode(page, canvas)).toBe(true);
    await expect(ambientMap(page)).toHaveAttribute("data-ambient-trucks", "on");
  });

  test("Escape in the editor Plan a Trip opened returns to the landing", async ({ page }) => {
    await planATrip(page);
    await commandBar(page).fill("Woodridge, IL to Denver, CO");

    await page.keyboard.press("Escape");

    await expect(hero(page)).toBeVisible();
    await expect(tripEditor(page)).toHaveCount(0);
    await expect(stormlineMark(page)).toHaveCount(0);
    expect(new URL(page.url()).search).toBe("");
    // Plan a Trip starts over with an empty command bar.
    await page.getByRole("button", { name: "Plan a Trip", exact: true }).press("Enter");
    await expect(commandBar(page)).toBeFocused();
    await expect(commandBar(page)).toHaveValue("");
  });

  test("Flow 4 step 4 a shared link plans exactly once and never shows the landing", async ({
    page,
    browser,
  }) => {
    await stubClipboard(page);
    await planATrip(page);
    await planWoodridgeDenverByKeyboard(page);
    await page.getByRole("button", { name: "Share Trip" }).press("Enter");
    await expect(page.getByRole("status").filter({ hasText: "Trip link copied." })).toHaveCount(1);
    const copied = await page.evaluate(() => Reflect.get(window, "__copied"));
    if (typeof copied !== "string") throw new Error("Nothing was copied");

    // The recipient is another browser: none of the sender's Recorded Trips to replay.
    const { baseURL, viewport, reducedMotion } = test.info().project.use;
    const recipientContext = await browser.newContext({ baseURL, viewport, reducedMotion });
    const recipient = await recipientContext.newPage();
    await watchForHero(recipient);
    const plans = countPlanRequests(recipient);
    const planned = nextPlan(recipient);
    const link = new URL(copied);
    await openApp(recipient, { path: `${link.pathname}${link.search}` });
    await planned;
    await expect(routeSwitcher(recipient)).toHaveCount(3);
    await expect(tripEditor(recipient)).toHaveCount(0);

    expect(plans.count).toBe(1);
    expect(await recipient.evaluate(() => Reflect.get(window, "__heroMounted"))).toBe(false);
    await expect(hero(recipient)).toHaveCount(0);
    await expect(stormlineMark(recipient)).toBeVisible();
    await recipientContext.close();
  });

  test("Flow 4 step 9 the Stormline mark asks before dropping unsaved edits, then returns to the landing", async ({
    page,
  }) => {
    await planATrip(page);
    await planWoodridgeDenverByKeyboard(page);
    expect(new URL(page.url()).searchParams.get("from")).toBe("Woodridge, IL");
    const canvas = await mapCanvas(page).elementHandle();
    if (!canvas) throw new Error("The map has no canvas");

    // An unsaved edit in the editor: a new Load weight that has not been planned.
    await page
      .getByRole("region", { name: "Trip" })
      .getByRole("button", { name: "Edit Trip" })
      .press("Enter");
    const editor = tripEditor(page);
    await expect(editor).toBeVisible();
    const load = editor.getByLabel("Load weight", { exact: true });
    await load.fill("30,000");
    // Enter puts the value in the draft (it never plans).
    await load.press("Enter");

    await stormlineMark(page).dispatchEvent("click");
    const confirm = page.getByRole("alertdialog");
    await expect(confirm).toBeVisible();
    // Stay keeps the editor and its edit.
    await confirm.getByRole("button", { name: "Stay" }).press("Enter");
    await expect(confirm).toHaveCount(0);
    await expect(load).toHaveValue("30,000");

    await stormlineMark(page).dispatchEvent("click");
    await expect(confirm).toBeVisible();
    await confirm.getByRole("button", { name: "Leave" }).press("Enter");

    await expect(hero(page)).toBeVisible();
    await expect(editor).toHaveCount(0);
    await expect(stormlineMark(page)).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Trip" })).toHaveCount(0);
    expect(new URL(page.url()).search).toBe("");
    expect(await isSameNode(page, canvas)).toBe(true);
    await expect(ambientMap(page)).toHaveAttribute("data-ambient-trucks", "on");

    // The planned Trip is still in the editor's Recent trips.
    await page.getByRole("button", { name: "Plan a Trip", exact: true }).press("Enter");
    await expect(commandBar(page)).toBeFocused();
    await editor.getByRole("button", { name: "Recent trips" }).click();
    const recent = page
      .locator("[data-slot=popover-content]")
      .getByRole("region", { name: "Recent trips" });
    await expect(recent.getByRole("button", { name: /^Woodridge, IL → Denver, CO/ })).toBeVisible();
  });

  test("the Stormline mark returns to the landing at once when nothing is unsaved", async ({
    page,
  }) => {
    await planATrip(page);
    await planWoodridgeDenverByKeyboard(page);
    await stormlineMark(page).click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(hero(page)).toBeVisible();
    expect(new URL(page.url()).search).toBe("");
    // Plan a Trip opens an empty editor: Reset cleared the Trip and its plan.
    await page.getByRole("button", { name: "Plan a Trip", exact: true }).click();
    await expect(commandBar(page)).toBeFocused();
    await expect(commandBar(page)).toHaveValue("");
    await expect(routeSwitcher(page)).toHaveCount(0);
    await tripEditor(page).getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(hero(page)).toBeVisible();
  });
});
