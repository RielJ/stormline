import { expect, test, type Locator, type Page } from "@playwright/test";

import { cancelEditor, openApp, placeField, searchPlace, tripEditor } from "./support/app";
import { mapSettled } from "./support/map";
import { LAKE_MICHIGAN, routeWaterTiles, waterStyle } from "./support/water";

type Field = "origin" | "destination";

const WOODRIDGE = { label: "Woodridge, IL", lat: 41.747, lon: -88.0503 };
/** Where the current-location tests stand: Salina, KS, 40 m accuracy. */
const SALINA = { latitude: 38.8405, longitude: -97.6108, accuracy: 40 };
const SET_AS: Record<Field, string> = {
  origin: "Set as origin",
  destination: "Set as destination",
};

/**
 * Every `/api/` request the page sends from now on, as "GET /api/geocode/reverse". Clear it
 * with `requests.length = 0` to count from a later point.
 */
function recordApiRequests(page: Page): string[] {
  const requests: string[] = [];
  page.on("request", (r) => {
    const { pathname } = new URL(r.url());
    if (pathname.startsWith("/api/")) requests.push(`${r.method()} ${pathname}`);
  });
  return requests;
}

/** Answers reverse lookups with Salina, KS (the coordinate in the answer is ignored). */
async function mockReverse(page: Page, label = "Salina, KS"): Promise<void> {
  await page.route("**/api/geocode/reverse?*", (route) =>
    route.fulfill({ json: { label, lat: 38.8405, lon: -97.6108, country: "US" } }),
  );
}

/**
 * Sets the origin to Woodridge, IL from a mocked place search, and waits for the time-zone
 * lookup that a new origin starts, so later request counts begin quiet.
 */
async function searchWoodridge(page: Page): Promise<void> {
  await page.route("**/api/geocode/suggest?*", (route) =>
    route.fulfill({ json: [{ ...WOODRIDGE, country: "US" }] }),
  );
  const timeZone = page.waitForResponse(
    (r) => new URL(r.url()).pathname === "/api/geocode/timezone",
  );
  await searchPlace(page, "origin", "Woodridge");
  await page.getByRole("option", { name: /Woodridge, IL/ }).click();
  await expect(placeField(page, "origin")).toHaveValue("Woodridge, IL");
  await timeZone;
}

function pickingPill(page: Page): Locator {
  return page.getByTestId("picking-pill");
}

/** The endpoint pin of `field`: provisional while it is being picked, confirmed otherwise. */
function pin(page: Page, field: Field): Locator {
  return page.getByTestId(`endpoint-pin-${field}`);
}

/** Opens `field`'s menu in the Trip editor and starts picking it on the map. */
async function chooseOnMap(page: Page, field: Field): Promise<void> {
  await placeField(page, field).click();
  await page.getByRole("option", { name: "Choose on map" }).click();
  await expect(pickingPill(page)).toBeVisible();
  await expect(tripEditor(page)).toBeHidden();
}

/** Clicks the map at a fraction of its width and height. */
async function clickMap(page: Page, fx: number, fy: number): Promise<void> {
  const box = await page.locator(".maplibregl-canvas").boundingBox();
  if (!box) throw new Error("map canvas not found");
  await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
}

/** Drags `target` by (dx, dy) pixels with the mouse, in small steps. */
async function drag(page: Page, target: Locator, dx: number, dy: number): Promise<void> {
  const box = await target.boundingBox();
  if (!box) throw new Error("drag target not found");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 12 });
  await page.mouse.up();
}

/** The pill's provisional coordinate read-out. */
function pickCoordinate(page: Page): Locator {
  return pickingPill(page).getByTestId("pick-coordinate");
}

/** Waits two frames: long enough for a click's effects (and any request) to start. */
async function nextFrames(page: Page): Promise<void> {
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
}

test("Flow 2 step 4: Choose on map in the origin menu picks the origin, never the destination", async ({
  page,
}) => {
  await page.route("**/api/geocode/suggest?*", (route) =>
    route.fulfill({ json: [{ ...WOODRIDGE, country: "US" }] }),
  );
  await openApp(page);
  await searchPlace(page, "origin", "Woodridge");
  await expect(page.getByRole("option", { name: /Woodridge, IL/ })).toBeVisible();
  // The menu leads with Choose on map, then current location, then the results.
  const options = page.getByRole("option");
  await expect(options.nth(0)).toHaveText(/Choose on map/);
  await expect(options.nth(1)).toHaveText(/Use current location as origin/);
  await expect(options.nth(2)).toHaveText(/Woodridge, IL/);

  await page.getByRole("option", { name: "Choose on map" }).click();
  await expect(pickingPill(page).getByRole("status")).toHaveText("Choose origin on map");
  await pickingPill(page).getByRole("button", { name: "Back to Trip" }).click();

  await expect(tripEditor(page)).toBeVisible();
  await expect(placeField(page, "destination")).toHaveValue("");
  await expect(placeField(page, "origin")).toHaveValue("Woodridge");
});

test("Flow 2 step 5: origin picking turns the editor into the picking pill", async ({ page }) => {
  await openApp(page);
  const requests = recordApiRequests(page);
  await chooseOnMap(page, "origin");

  // Desktop: top center, announced, with Back to Trip and no pin yet.
  const pill = pickingPill(page);
  await expect(pill.getByRole("status")).toHaveText("Choose origin on map");
  await expect(pill.getByRole("button", { name: "Back to Trip" })).toBeVisible();
  await expect(pin(page, "origin")).toHaveCount(0);
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("no viewport");
  const desktop = await pill.boundingBox();
  if (!desktop) throw new Error("pill not found");
  expect(Math.abs(desktop.x + desktop.width / 2 - viewport.width / 2)).toBeLessThan(2);
  expect(desktop.y).toBeLessThan(viewport.height / 4);

  // Phone: bottom center.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(async () => (await pill.boundingBox())?.y ?? 0).toBeGreaterThan(844 / 2);
  const phone = await pill.boundingBox();
  if (!phone) throw new Error("pill not found");
  expect(Math.abs(phone.x + phone.width / 2 - 390 / 2)).toBeLessThan(2);
  expect(phone.y + phone.height).toBeLessThanOrEqual(844);
  expect(requests).toEqual([]);
});

test(
  "Flow 2 step 6: one click places a provisional origin pin and the pill stays open",
  { tag: "@cross-browser" },
  async ({ page }) => {
    await openApp(page);
    const requests = recordApiRequests(page);
    await chooseOnMap(page, "origin");

    await clickMap(page, 0.5, 0.5);
    await expect(pin(page, "origin")).toHaveAttribute("data-pin", "provisional");
    await expect(pickCoordinate(page)).toHaveText(/^\d+\.\d{4}° N, \d+\.\d{4}° W$/);
    const first = await pickCoordinate(page).textContent();
    await expect(pickingPill(page)).toBeVisible();
    await expect(page.getByTestId("pin-confirmation")).toContainText(SET_AS.origin);

    // Another click moves the same pin.
    await clickMap(page, 0.6, 0.55);
    await expect(pickCoordinate(page)).not.toHaveText(first ?? "");
    await expect(pin(page, "origin")).toHaveCount(1);
    await expect(pickingPill(page)).toBeVisible();
    await nextFrames(page);
    expect(requests).toEqual([]);
  },
);

test("Flow 2 step 7: drag the provisional pin, then Set as origin below it brings back the editor", async ({
  page,
}) => {
  await mockReverse(page);
  await openApp(page);
  const requests = recordApiRequests(page);
  await chooseOnMap(page, "origin");
  await clickMap(page, 0.5, 0.5);
  const placed = await pickCoordinate(page).textContent();

  await drag(page, pin(page, "origin"), 80, 40);
  await expect(pickCoordinate(page)).not.toHaveText(placed ?? "");
  // The blank E2E base map has no roads, so no snap is offered.
  await expect(pickingPill(page).getByRole("button", { name: /Snap to road/ })).toHaveCount(0);
  await expect(page.getByTestId("pin-confirmation")).toBeVisible();
  await nextFrames(page);
  expect(requests).toEqual([]);

  await page.getByTestId("pin-confirmation").getByRole("button", { name: SET_AS.origin }).click();
  await expect(tripEditor(page)).toBeVisible();
  await expect(pickingPill(page)).toBeHidden();
  await expect(placeField(page, "origin")).toHaveValue("Near Salina, KS");
  // The next incomplete field takes focus.
  await expect(placeField(page, "destination")).toBeFocused();
  expect(requests.filter((r) => r === "GET /api/geocode/reverse")).toHaveLength(1);
  expect(requests.filter((r) => r.endsWith("/api/plan"))).toEqual([]);
});

test("Flow 2 step 9: destination picking eases the camera toward the origin", async ({ page }) => {
  await openApp(page);
  await searchWoodridge(page);
  const requests = recordApiRequests(page);
  await chooseOnMap(page, "destination");

  await mapSettled(page);
  const map = await page.locator(".maplibregl-map").boundingBox();
  const origin = await pin(page, "origin").boundingBox();
  if (!map || !origin) throw new Error("map or origin pin not found");
  // The pin's tip (its bottom center) marks the origin.
  const tip = { x: origin.x + origin.width / 2, y: origin.y + origin.height };
  expect(Math.abs(tip.x - (map.x + map.width / 2))).toBeLessThan(40);
  expect(Math.abs(tip.y - (map.y + map.height / 2))).toBeLessThan(40);
  await expect(pin(page, "origin")).toHaveAttribute("data-pin", "confirmed");
  expect(requests).toEqual([]);
});

test("Flow 2 step 10: Set as destination fits both pins and the reverse label moves neither", async ({
  page,
}) => {
  let answer: () => void = () => {};
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route("**/api/geocode/reverse?*", async (route) => {
    await answered;
    await route.fulfill({
      json: { label: "Kansas City, MO", lat: 39.0997, lon: -94.5786, country: "US" },
    });
  });
  await openApp(page);
  await searchWoodridge(page);
  const suggestions = tripEditor(page).getByRole("region", { name: "Suggested destinations" });
  await expect(suggestions).toBeVisible();
  const requests = recordApiRequests(page);

  await chooseOnMap(page, "destination");
  await mapSettled(page);
  await clickMap(page, 0.35, 0.6);
  await expect(pin(page, "destination")).toHaveAttribute("data-pin", "provisional");
  // Clear of the pin's confirmation, which sits right under the pin.
  await clickMap(page, 0.6, 0.4);
  await nextFrames(page);
  expect(requests).toEqual([]);

  await pickingPill(page).getByRole("button", { name: SET_AS.destination }).click();
  await expect(tripEditor(page)).toBeVisible();
  await expect(suggestions).toHaveCount(0);
  await expect(placeField(page, "destination")).toHaveValue(/^Pin at /);

  // Both pins are in view once the camera has fitted them.
  await mapSettled(page);
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("no viewport");
  const before: Record<Field, { x: number; y: number }> = {
    origin: { x: 0, y: 0 },
    destination: { x: 0, y: 0 },
  };
  for (const field of ["origin", "destination"] as const) {
    await expect(pin(page, field)).toHaveAttribute("data-pin", "confirmed");
    const box = await pin(page, field).boundingBox();
    if (!box) throw new Error(`${field} pin not found`);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
    before[field] = { x: box.x, y: box.y };
  }

  // The reverse label arrives and names the pin without moving it.
  answer();
  await expect(placeField(page, "destination")).toHaveValue("Near Kansas City, MO");
  await expect(placeField(page, "origin")).toHaveValue("Woodridge, IL");
  await mapSettled(page);
  for (const field of ["origin", "destination"] as const) {
    const box = await pin(page, field).boundingBox();
    expect(box?.x).toBeCloseTo(before[field].x, 0);
    expect(box?.y).toBeCloseTo(before[field].y, 0);
  }
  expect(requests.filter((r) => r === "GET /api/geocode/reverse")).toHaveLength(1);
  expect(requests.filter((r) => r.endsWith("/api/plan"))).toEqual([]);
});

test("confirming a map pick keeps every Trip editor input controlled", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await mockReverse(page);
  await openApp(page);

  // Before an origin, Departure time is a disabled text field. React keeps that element for
  // the datetime field once the origin's zone is known, so it must be controlled already:
  // a controlled input carries its value as an attribute. (The E2E build is a production
  // build, which drops React's "uncontrolled to controlled" warning; this check does not
  // depend on it.)
  const departure = tripEditor(page).getByLabel("Departure time");
  await expect(departure).toBeDisabled();
  await expect(departure).toHaveAttribute("value", "");

  await chooseOnMap(page, "origin");
  await clickMap(page, 0.5, 0.5);
  await page.getByTestId("pin-confirmation").getByRole("button", { name: SET_AS.origin }).click();
  await expect(placeField(page, "origin")).toHaveValue("Near Salina, KS");
  await expect(departure).toHaveAttribute("type", "datetime-local");
  await expect(departure).toBeEnabled();
  expect(errors.filter((text) => /uncontrolled/i.test(text))).toEqual([]);
});

test("Flow 2 step 11: Back to Trip after a drag restores the previous origin and never plans", async ({
  page,
}) => {
  await openApp(page);
  await searchWoodridge(page);
  const requests = recordApiRequests(page);

  // Editing a set origin starts with its pin, ready to drag.
  await chooseOnMap(page, "origin");
  await expect(pin(page, "origin")).toHaveAttribute("data-pin", "provisional");
  const start = await pickCoordinate(page).textContent();
  expect(start).toBe("41.7470° N, 88.0503° W");
  await drag(page, pin(page, "origin"), -60, 30);
  await expect(pickCoordinate(page)).not.toHaveText(start ?? "");

  await pickingPill(page).getByRole("button", { name: "Back to Trip" }).click();
  await expect(tripEditor(page)).toBeVisible();
  await expect(placeField(page, "origin")).toHaveValue("Woodridge, IL");
  await expect(pin(page, "origin")).toHaveAttribute("data-pin", "confirmed");

  // Escape goes back the same way.
  await chooseOnMap(page, "origin");
  await clickMap(page, 0.4, 0.5);
  await page.keyboard.press("Escape");
  await expect(tripEditor(page)).toBeVisible();
  await expect(placeField(page, "origin")).toHaveValue("Woodridge, IL");
  await nextFrames(page);
  expect(requests).toEqual([]);
});

for (const field of ["origin", "destination"] as const) {
  test(`Flow 2 step 14: current location as ${field} picks only the ${field}, with no app request`, async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation(SALINA);
    await page.addInitScript(() => {
      const calls = { current: 0, watch: 0 };
      Object.assign(window, { geolocationCalls: calls });
      const geolocation = navigator.geolocation;
      const current = geolocation.getCurrentPosition.bind(geolocation);
      geolocation.getCurrentPosition = (...args) => {
        calls.current += 1;
        current(...args);
      };
      geolocation.watchPosition = () => {
        calls.watch += 1;
        return 0;
      };
    });
    await mockReverse(page);
    await openApp(page);
    const requests = recordApiRequests(page);

    await placeField(page, field).click();
    await page.getByRole("option", { name: `Use current location as ${field}` }).click();
    const pill = pickingPill(page);
    await expect(pill.getByRole("status")).toHaveText(`Choose ${field} on map`);
    await expect(pin(page, field)).toHaveAttribute("data-pin", "provisional");
    await expect(pickCoordinate(page)).toContainText("38.8405° N, 97.6108° W");
    await expect(pill.getByTestId("pick-accuracy")).toHaveText(/±130 ft/);
    // Only this field's action is offered.
    const other = field === "origin" ? "destination" : "origin";
    await expect(page.getByRole("button", { name: SET_AS[other] })).toHaveCount(0);
    await nextFrames(page);
    expect(requests).toEqual([]);

    await pill.getByRole("button", { name: SET_AS[field] }).click();
    await expect(tripEditor(page)).toBeVisible();
    await expect(placeField(page, field)).toHaveValue("Near Salina, KS");
    await expect(placeField(page, other)).toHaveValue("");
    expect(requests.filter((r) => r === "GET /api/geocode/reverse")).toHaveLength(1);
    expect(requests.filter((r) => r.endsWith("/api/plan"))).toEqual([]);
    const calls = await page.evaluate(
      () =>
        (window as unknown as { geolocationCalls: { current: number; watch: number } })
          .geolocationCalls,
    );
    expect(calls).toEqual({ current: 1, watch: 0 });
  });
}

test("Flow 2 step 14: a denied location leaves the field unchanged and offers Try again", async ({
  page,
}) => {
  // The browser answers as if the user had denied the permission prompt.
  await page.addInitScript(() => {
    navigator.geolocation.getCurrentPosition = (_success, error) => {
      error?.({
        code: 1,
        message: "User denied Geolocation",
        PERMISSION_DENIED: 1,
        POSITION_UNAVAILABLE: 2,
        TIMEOUT: 3,
      });
    };
  });
  await openApp(page);
  const requests = recordApiRequests(page);

  await placeField(page, "destination").click();
  await page.getByRole("option", { name: "Use current location as destination" }).click();
  const alert = tripEditor(page).getByRole("alert");
  await expect(alert).toContainText("Location permission was denied");
  await expect(alert.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(pickingPill(page)).toHaveCount(0);
  await expect(placeField(page, "destination")).toHaveValue("");

  await alert.getByRole("button", { name: "Try again" }).click();
  await expect(alert).toContainText("Location permission was denied");
  await expect(pickingPill(page)).toHaveCount(0);
  expect(requests).toEqual([]);
});

test("a click outside the US and Canada places no pin, and the pill says why", async ({ page }) => {
  await openApp(page);
  const requests = recordApiRequests(page);
  await chooseOnMap(page, "origin");

  // Pan south of the opening view, then click in Central America.
  const box = await page.locator(".maplibregl-canvas").boundingBox();
  if (!box) throw new Error("map canvas not found");
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.8);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.2, { steps: 12 });
  await page.mouse.up();
  await mapSettled(page);
  await clickMap(page, 0.5, 0.75);
  await expect(pickingPill(page).getByRole("alert")).toHaveText(
    "Pick a point in the US or Canada.",
  );
  await expect(pin(page, "origin")).toHaveCount(0);
  expect(requests).toEqual([]);
});

/** The pill's read-out, e.g. "38.8405° N, 97.6108° W", as [lon, lat]. */
function parseCoordinate(text: string | null): [number, number] {
  const match = /^([\d.]+)° ([NS]), ([\d.]+)° ([EW])$/.exec(text ?? "");
  if (!match) throw new Error(`not a coordinate: ${text}`);
  const lat = Number(match[1]) * (match[2] === "S" ? -1 : 1);
  const lon = Number(match[3]) * (match[4] === "W" ? -1 : 1);
  return [lon, lat];
}

/** Web Mercator in world units of 0..1, y down. */
function world([lon, lat]: [number, number]): { x: number; y: number } {
  const sin = Math.sin((lat * Math.PI) / 180);
  return { x: (lon + 180) / 360, y: 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI) };
}

test("a provisional pin dragged onto water or outside the US and Canada stays where it was", async ({
  page,
}) => {
  await routeWaterTiles(page);
  await openApp(page, { style: waterStyle() });
  const requests = recordApiRequests(page);
  await chooseOnMap(page, "origin");
  const canvas = await page.locator(".maplibregl-canvas").boundingBox();
  if (!canvas) throw new Error("map canvas not found");

  // Two clicks on land, 100 px apart, give the pin's coordinate and the map's scale.
  const first = { x: canvas.x + canvas.width * 0.3, y: canvas.y + canvas.height * 0.6 };
  await page.mouse.click(first.x, first.y);
  await expect(pin(page, "origin")).toHaveAttribute("data-pin", "provisional");
  const firstText = await pickCoordinate(page).textContent();
  const a = parseCoordinate(firstText);
  await page.mouse.click(first.x + 100, first.y);
  await expect(pickCoordinate(page)).not.toHaveText(firstText ?? "");
  const at = await pickCoordinate(page).textContent();
  const b = parseCoordinate(at);
  const pxPerWorld = 100 / (world(b).x - world(a).x);
  /** How far the pin must move, in pixels, to reach `target`. */
  const offsetTo = (target: [number, number]) => ({
    dx: (world(target).x - world(b).x) * pxPerWorld,
    dy: (world(target).y - world(b).y) * pxPerWorld,
  });
  await mapSettled(page);
  const pinBox = async () => {
    const box = await pin(page, "origin").boundingBox();
    if (!box) throw new Error("origin pin not found");
    return box;
  };
  const placed = await pinBox();
  const alert = pickingPill(page).getByRole("alert");
  await expect(alert).toHaveCount(0);

  // Onto Lake Michigan: the water probe rejects the drop, as it rejects a click there.
  const lake = offsetTo([
    (LAKE_MICHIGAN.west + LAKE_MICHIGAN.east) / 2,
    (LAKE_MICHIGAN.south + LAKE_MICHIGAN.north) / 2,
  ]);
  await drag(page, pin(page, "origin"), lake.dx, lake.dy);
  await expect(alert).toHaveText("That's water. Pick a point on land.");
  await expect(pickCoordinate(page)).toHaveText(at ?? "");
  const afterLake = await pinBox();
  expect(afterLake.x).toBeCloseTo(placed.x, 0);
  expect(afterLake.y).toBeCloseTo(placed.y, 0);

  // Pan the map up, so Mexico City comes onto it, then drop the pin there.
  await page.mouse.move(canvas.x + canvas.width * 0.8, canvas.y + canvas.height * 0.8);
  await page.mouse.down();
  await page.mouse.move(canvas.x + canvas.width * 0.8, canvas.y + canvas.height * 0.55, {
    steps: 12,
  });
  await page.mouse.up();
  await mapSettled(page);
  const panned = await pinBox();
  const mexicoCity = offsetTo([-99.13, 19.43]);
  // The drop point is on the map, so the drag ends there.
  expect(first.y + (panned.y - placed.y) + mexicoCity.dy).toBeLessThan(canvas.y + canvas.height);
  await drag(page, pin(page, "origin"), mexicoCity.dx, mexicoCity.dy);
  await expect(alert).toHaveText("Pick a point in the US or Canada.");
  await expect(pickCoordinate(page)).toHaveText(at ?? "");
  const afterMexico = await pinBox();
  expect(afterMexico.x).toBeCloseTo(panned.x, 0);
  expect(afterMexico.y).toBeCloseTo(panned.y, 0);
  await nextFrames(page);
  expect(requests).toEqual([]);
});

test("a map click outside a picking session opens nothing and sends no request", async ({
  page,
}) => {
  await openApp(page);
  await cancelEditor(page);
  const requests = recordApiRequests(page);

  await clickMap(page, 0.5, 0.45);
  await nextFrames(page);
  await expect(tripEditor(page)).toHaveCount(0);
  await expect(pickingPill(page)).toHaveCount(0);
  await expect(page.locator("[data-testid^='endpoint-pin-']")).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(requests).toEqual([]);
});
