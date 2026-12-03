import { expect, test, type Page } from "@playwright/test";

import { openApp, planWoodridgeDenver } from "./support/app";

type Focus = { role: string; name: string; visible: boolean };

/**
 * Records every element that takes focus: its role and accessible name, and whether a focus
 * ring is drawn. Reading the log every few Tab presses keeps the walk to few round trips,
 * which matters when software-WebGL workers share a loaded machine.
 */
function recordFocus(page: Page) {
  return page.evaluate(() => {
    const log: { role: string; name: string; visible: boolean }[] = [];
    (window as unknown as { focusLog: typeof log }).focusLog = log;
    document.addEventListener("focusin", (e) => {
      const el = e.target;
      if (!(el instanceof HTMLElement)) return;
      const style = getComputedStyle(el);
      const ring =
        (style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) > 0) ||
        style.boxShadow !== "none";
      log.push({
        role: el.getAttribute("role") ?? el.tagName.toLowerCase(),
        name:
          el.getAttribute("aria-label") ??
          (el.id ? document.querySelector(`label[for="${el.id}"]`)?.textContent : null) ??
          el.textContent?.trim() ??
          "",
        visible: el.matches(":focus-visible") && ring,
      });
    });
  });
}

function focusLog(page: Page): Promise<Focus[]> {
  return page.evaluate(() => (window as unknown as { focusLog: Focus[] }).focusLog);
}

/** Tabs forward until `matches` has taken focus, and returns the focus log so far. */
async function tabTo(page: Page, matches: (f: Focus) => boolean, limit = 64): Promise<Focus[]> {
  for (let i = 0; i < limit; i += 8) {
    for (let k = 0; k < 8; k += 1) await page.keyboard.press("Tab");
    const log = await focusLog(page);
    if (log.some(matches)) return log;
  }
  throw new Error("Tab never reached the element");
}

test("Seam 4: Tab reaches the form, the lanes, the slider, the play buttons and the pill, each with a visible focus ring", async ({
  page,
}) => {
  await openApp(page);
  await planWoodridgeDenver(page);
  await page.locator("body").click({ position: { x: 1, y: 1 } });
  await recordFocus(page);

  // In page order: the Trip card, the Recommendation card, then the dock's play buttons,
  // lanes and slider. Each takes focus with a visible ring.
  const stops: [string, (f: Focus) => boolean][] = [
    ["Load weight", (f) => f.name.includes("Load weight")],
    ["Route A switcher", (f) => /^Route A, recommended, worst/.test(f.name)],
    ["Drive Route A", (f) => f.name.startsWith("Drive Route A")],
    ["Play all", (f) => f.name.startsWith("Play all")],
    ["Route B lane", (f) => /^Route B, \d/.test(f.name)],
    ["slider", (f) => f.role === "slider"],
  ];
  const log = await tabTo(page, (f) => f.role === "slider");
  let from = 0;
  for (const [label, matches] of stops) {
    const at = log.findIndex((f, i) => i >= from && matches(f));
    expect(at, `Tab reaches ${label} after the stops before it`).toBeGreaterThanOrEqual(0);
    const f = log[at];
    expect(f?.visible, `focus ring on ${f?.role} "${f?.name}"`).toBe(true);
    from = at + 1;
  }
  await page.getByRole("slider").focus();

  // The slider steps by whole hours from the keyboard.
  const slider = page.getByRole("slider");
  await expect(slider).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(slider).toHaveAttribute("aria-valuenow", "1");

  // Play all from the keyboard; the cards leave the Tab order and the pill's ✕ is reachable.
  await page.getByRole("button", { name: "Play all" }).focus();
  await page.keyboard.press("Enter");
  const pill = page.getByTestId("playback-pill");
  await expect(pill).toBeVisible();
  const exits = (await tabTo(page, (f) => f.name === "Exit playback")).filter(
    (f) => f.name === "Exit playback",
  );
  expect(exits.at(-1)?.visible).toBe(true);
  await page
    .getByTestId("playback-pill")
    .getByRole("button", { name: "Exit playback" })
    .press("Enter");
  await expect(pill).toHaveCount(0, { timeout: 15_000 });
});

test("Seam 4: Risk levels read as text with an icon, and every data source is credited", async ({
  page,
}) => {
  await openApp(page);
  await planWoodridgeDenver(page);

  // The dock's key names every level next to its icon.
  const key = page.getByRole("list", { name: "Risk level key" });
  for (const label of ["Low", "Moderate", "High", "Severe", "No Travel"]) {
    const item = key.getByRole("listitem").filter({ hasText: new RegExp(`^${label}$`) });
    await expect(item).toBeVisible();
    await expect(item.locator("svg")).toHaveCount(1);
  }

  const credits = page.locator(".maplibregl-ctrl-attrib");
  for (const source of [
    "OpenStreetMap",
    "OpenFreeMap",
    "OpenMapTiles",
    "Open-Meteo",
    "CC-BY 4.0",
    "TomTom",
  ]) {
    await expect(credits.getByRole("link", { name: new RegExp(source) })).toBeVisible();
  }
  // Not hidden under the dock: the credits end above its top edge.
  const creditsBox = await credits.boundingBox();
  const dockBox = await page.getByRole("region", { name: "Route timeline" }).boundingBox();
  expect(creditsBox!.y + creditsBox!.height).toBeLessThanOrEqual(dockBox!.y);
});

test("Seam 4: the Checkpoint drawer opens from Worst checkpoint, steps with ↓, shows its hour on the timeline, and Esc returns focus", async ({
  page,
}) => {
  await openApp(page);
  const plan = await planWoodridgeDenver(page);
  const route = plan.routes.find((r) => r.id === plan.recommendation.route_id);
  if (!route) throw new Error("no Recommended route");

  const worst = page.getByRole("button", { name: /Worst checkpoint/ });
  await worst.click();
  const drawer = page.getByRole("dialog", { name: "Checkpoint detail" });
  await expect(drawer).toBeVisible();
  // The drawer shows the Checkpoint the button names, and its row has focus for ↑/↓.
  const mile = (await worst.textContent())?.match(/mile ([\d,]+)/)?.[1];
  expect(mile).toBeTruthy();
  await expect(drawer).toContainText(`mile ${mile}`);
  const position = drawer.getByText(/^Checkpoint \d+ of \d+$/);
  const [, at, of] = (await position.textContent())?.match(/(\d+) of (\d+)/) ?? [];
  await expect(drawer.locator("[aria-current=true]")).toBeFocused();

  await page.keyboard.press("ArrowDown");
  const k = Number(at) + 1;
  await expect(position).toHaveText(`Checkpoint ${k} of ${of}`);
  await expect(drawer.locator("[aria-current=true]")).toBeFocused();

  // "Show this hour" moves the slider to the whole hour of that Checkpoint's ETA.
  const checkpoint = route.checkpoints[k - 1];
  const departs = route.checkpoints[0];
  if (!checkpoint || !departs) throw new Error("no Checkpoint");
  const hours = (Date.parse(checkpoint.eta_utc) - Date.parse(departs.eta_utc)) / 3_600_000;
  await drawer.getByRole("button", { name: "Show this hour on the timeline" }).click();
  await expect(page.getByRole("slider")).toHaveAttribute(
    "aria-valuenow",
    String(Math.floor(Math.min(48, hours))),
  );

  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(worst).toBeFocused();
});
