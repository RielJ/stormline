import { expect, test, type Page } from "@playwright/test";

import { BLANK_STYLE, openApp, openWoodridgeDenver, tripEditor, formButton } from "./support/app";

/**
 * The blank style plus one empty source carrying the live tiles' credit: the app adds only
 * the credits the basemap does not, so the tile credit must come from the style.
 */
const CREDITED_STYLE = {
  ...BLANK_STYLE,
  sources: {
    tiles: {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
      attribution:
        '<a href="https://openfreemap.org">OpenFreeMap</a> <a href="https://www.openmaptiles.org/">&copy; OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    },
  },
  layers: [...BLANK_STYLE.layers, { id: "tiles", type: "line", source: "tiles" }],
};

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
  await openWoodridgeDenver(page);
  // Playback waits for the first Heatmap frame; until then its buttons are disabled and skipped.
  await expect(page.getByRole("button", { name: "Play all" })).toBeEnabled({ timeout: 15_000 });
  await page.locator("body").click({ position: { x: 1, y: 1 } });
  await recordFocus(page);

  // In page order: the Trip card, the Recommendation card, then the dock's play buttons,
  // lanes and slider. Each takes focus with a visible ring.
  const stops: [string, (f: Focus) => boolean][] = [
    ["Edit Trip", (f) => f.name === "Edit Trip"],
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
  await openWoodridgeDenver(page, { style: CREDITED_STYLE });

  // The dock's key names every level next to its icon.
  const key = page.getByRole("list", { name: "Risk level key" });
  for (const label of ["Low", "Moderate", "High", "Severe", "No Travel"]) {
    const item = key.getByRole("listitem").filter({ hasText: new RegExp(`^${label}$`) });
    await expect(item).toBeVisible();
    await expect(item.locator("svg")).toHaveCount(1);
  }

  // With a Trip plan, the credits fold into an (i) beside the zoom buttons and open on
  // hover or keyboard focus; a click pins them open.
  const credits = page.locator(".maplibregl-ctrl-attrib");
  const info = credits.locator(".maplibregl-ctrl-attrib-button");
  const sources = [
    "OpenStreetMap",
    "OpenFreeMap",
    "OpenMapTiles",
    "Open-Meteo",
    "CC-BY 4.0",
    "TomTom",
  ];
  await expect(info).toBeVisible();
  await expect(credits.getByRole("link", { name: /TomTom/ })).toBeHidden();
  const infoBox = (await info.boundingBox())!;
  const zoomBox = (await page.getByRole("button", { name: "Zoom in" }).boundingBox())!;
  expect(infoBox.x + infoBox.width).toBeLessThanOrEqual(zoomBox.x);
  await info.hover();
  for (const source of sources) {
    await expect(credits.getByRole("link", { name: new RegExp(source) })).toBeVisible();
  }
  await page.mouse.move(1, 1);
  await expect(credits.getByRole("link", { name: /TomTom/ })).toBeHidden();
  await info.focus();
  await expect(credits.getByRole("link", { name: /TomTom/ })).toBeVisible();
  await info.click();
  await page.mouse.move(1, 1);
  await info.blur();
  await expect(credits.getByRole("link", { name: /TomTom/ })).toBeVisible();
  // Each source is credited once, not again by the app's own list.
  await expect(credits).toContainText(/OpenStreetMap/);
  expect((await credits.innerText()).match(/OpenStreetMap|OpenMapTiles/g)).toHaveLength(2);
  // Not hidden under the dock: the credits end above its top edge.
  const creditsBox = await credits.boundingBox();
  const dockBox = await page.getByRole("region", { name: "Route timeline" }).boundingBox();
  expect(creditsBox!.y + creditsBox!.height).toBeLessThanOrEqual(dockBox!.y);
});

test("with no Trip plan shown, only the map is credited, beside the zoom buttons", async ({
  page,
}) => {
  const credits = page.locator(".maplibregl-ctrl-attrib");
  const zoomIn = page.getByRole("button", { name: "Zoom in" });
  const expectMapOnly = async () => {
    await expect(credits).toContainText(/OpenStreetMap/);
    await expect(credits).not.toContainText(/TomTom|Open-Meteo/);
    // To the left of the zoom buttons, on the right half of the window.
    const box = (await credits.boundingBox())!;
    const zoom = (await zoomIn.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(zoom.x);
    expect(box.x).toBeGreaterThan(page.viewportSize()!.width / 2);
  };

  // The landing draws no TomTom Route and no Open-Meteo forecast.
  await openApp(page, { style: CREDITED_STYLE, enter: "landing" });
  await expectMapOnly();

  // Nor does the planner before a Trip is planned.
  await formButton(page).click();
  await expect(tripEditor(page)).toBeVisible();
  await expectMapOnly();
});
