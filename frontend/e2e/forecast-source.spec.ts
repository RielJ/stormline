import { expect, test, type Page } from "@playwright/test";

import { formatPlannedAt } from "@/shared/lib/local-time";
import { coverageLine, updateAge } from "@/features/forecast-source/forecast-summary";

import { routeSwitcher } from "./support/app";
import {
  browserTimeZone,
  expandPill,
  firstPlan,
  forecastPill,
  gate,
  pillToggle,
  planPresetByKeyboard,
  routePlans,
  runDemoByKeyboard,
  shifted,
  updateForecastButton,
} from "./support/forecast-source";
import { FIRST_DEMO, recordBackendRequests } from "./support/demo";

const MINUTE_MS = 60_000;

/** The standard Waiting state's status card. */
function waitingStatus(page: Page) {
  return page.getByRole("status").filter({ hasText: "Preparing your Trip plan…" });
}

/** `stale_at` of a Trip plan; the backend always sets it when a forecast reached a Checkpoint. */
function staleAtOf(staleAt: string | null): string {
  if (staleAt === null) throw new Error("The Trip plan has no stale_at");
  return staleAt;
}

test.describe("forecast source pill", () => {
  test("Flow 5 step 6 the expanded pill lists providers, update age and coverage, and Update forecast re-plans the same Trip behind the Waiting state", async ({
    page,
  }) => {
    const update = gate();
    const { sent, plans } = await routePlans(page, {
      // The pill first renders ten minutes before the forecast goes stale.
      first: async (plan) => {
        const staleAt = staleAtOf(plan.forecast.stale_at);
        await page.clock.setFixedTime(shifted(staleAt, -10 * MINUTE_MS));
        return plan;
      },
      then: async (route) => {
        await update.held;
        await route.continue();
      },
    });
    await planPresetByKeyboard(page);
    const plan = await firstPlan(plans);
    const routes = plan.routes.length;
    await expect(routeSwitcher(page)).toHaveCount(routes);
    const { forecast } = plan;
    const staleAt = staleAtOf(forecast.stale_at);
    expect(forecast.providers.length).toBeGreaterThan(0);

    // Expanded: providers, update age, coverage and the planned time.
    await expandPill(page);
    const pill = forecastPill(page);
    const providers = forecast.providers.join(" + ");
    const age = updateAge({
      now: shifted(staleAt, -10 * MINUTE_MS),
      updatedAt: forecast.updated_at,
    });
    if (age === null) throw new Error("The Trip plan has no update time");
    const zone = await browserTimeZone(page);
    const planned = formatPlannedAt(forecast.planned_at, { weekday: false, timeZone: zone });
    await expect(pill).toContainText(`Forecast: ${providers}`);
    await expect(pill).toContainText(age);
    await expect(pill).toContainText(coverageLine(forecast.coverage));
    await expect(pill).toContainText(`planned ${planned}`);
    // Not stale yet: nothing to update.
    await expect(updateForecastButton(page)).toHaveCount(0);

    // Past stale_at the pill offers Update forecast.
    await page.clock.setFixedTime(shifted(staleAt, MINUTE_MS));
    await expect(pillToggle(page)).toContainText("out of date");
    const button = forecastPill(page).getByRole("button", { name: "Update forecast" });
    await expect(button).toBeVisible();
    await button.press("Enter");

    // Exactly one new POST /api/plan, with the same Trip; the old Routes are gone behind
    // the standard Waiting state.
    await expect.poll(() => sent.length).toBe(2);
    expect(sent[1]).toEqual(sent[0]);
    await expect(waitingStatus(page)).toBeVisible();
    await expect(routeSwitcher(page)).toHaveCount(0);
    await expect(forecastPill(page)).toHaveCount(0);

    update.release();
    await expect(routeSwitcher(page)).toHaveCount(routes);
    await expect(waitingStatus(page)).toHaveCount(0);
    await expect(forecastPill(page)).toBeVisible();
    expect(sent).toHaveLength(2);
  });

  test("no Update forecast before stale_at", async ({ page }) => {
    const { sent, plans } = await routePlans(page, {
      first: async (plan) => {
        await page.clock.setFixedTime(shifted(staleAtOf(plan.forecast.stale_at), -MINUTE_MS));
        return plan;
      },
    });
    await planPresetByKeyboard(page);
    await firstPlan(plans);
    await expect(pillToggle(page)).toBeVisible();
    await expect(pillToggle(page)).not.toContainText("out of date");
    await expandPill(page);
    await expect(updateForecastButton(page)).toHaveCount(0);
    expect(sent).toHaveLength(1);
  });

  test("a demo never offers Update forecast, even past stale_at", async ({ page }) => {
    // The recording's forecast is stale by the time anyone runs it.
    await page.clock.setFixedTime(shifted(staleAtOf(FIRST_DEMO.plan.forecast.stale_at), MINUTE_MS));
    const backend = recordBackendRequests(page);
    await runDemoByKeyboard(page);
    await expect(
      page.getByRole("status").filter({ hasText: "Demo Trip · Recorded forecast" }),
    ).toBeVisible();
    // Stale, yet nothing to update in a replayed demo: the pill says it is a recording.
    await expandPill(page);
    await expect(forecastPill(page)).toContainText("A demo replays a recorded forecast");
    await expect(forecastPill(page)).not.toContainText("This forecast is out of date.");
    await expect(updateForecastButton(page)).toHaveCount(0);
    expect(backend).toEqual([]);
  });

  test("with no forecast data the pill says weather is unavailable and offers no update", async ({
    page,
  }) => {
    const { plans } = await routePlans(page, {
      first: async (plan) => {
        // A day later: even a long-stale clock offers nothing without forecast data.
        await page.clock.setFixedTime(shifted(plan.forecast.planned_at, 24 * 60 * MINUTE_MS));
        return {
          ...plan,
          routes: plan.routes.map((r) => ({
            ...r,
            checkpoints: r.checkpoints.map((cp) => ({ ...cp, risk_level: "unknown" as const })),
          })),
          forecast: {
            ...plan.forecast,
            providers: [],
            updated_at: null,
            stale_at: null,
            coverage: 0,
          },
        };
      },
    });
    await planPresetByKeyboard(page);
    const plan = await firstPlan(plans);
    await expect(pillToggle(page)).toHaveText("Weather unavailable");
    await expandPill(page);
    const pill = forecastPill(page);
    const zone = await browserTimeZone(page);
    const planned = formatPlannedAt(plan.forecast.planned_at, { weekday: false, timeZone: zone });
    await expect(pill).toContainText(`planned ${planned}`);
    await expect(pill).toContainText("every Checkpoint is Unknown");
    await expect(pill).not.toContainText("coverage");
    await expect(updateForecastButton(page)).toHaveCount(0);

    // Escape collapses it and gives focus back to the toggle.
    await page.keyboard.press("Escape");
    await expect(pillToggle(page)).toHaveAttribute("aria-expanded", "false");
    await expect(pillToggle(page)).toBeFocused();
  });
});
