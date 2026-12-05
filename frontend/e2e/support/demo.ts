import { readFileSync } from "node:fs";

import { expect, type Page, type Response } from "@playwright/test";

import type { HeatmapResponse, PlanResponse } from "@/shared/api/types";
import { DEMO_REPLAYS } from "@/features/demo-replay/replays";
import type { DemoPresetId } from "@/features/trip-form/demo-presets";

/**
 * Run demo replays a recording (features/demo-replay): it fetches
 * `/demo-replays/<preset>.json` and never calls the plan or weather API. The recordings are
 * the committed live ones, so a demo test reads its expectations from them, not from the
 * E2E backend's fixtures.
 */
export const DEMO_REPLAY_FILES = "**/demo-replays/*.json";

/** A committed recording, as the test runner reads it from public/. */
export function demoReplayFile(id: DemoPresetId): { plan: PlanResponse; heatmap: HeatmapResponse } {
  const url = new URL(`../../public/demo-replays/${id}.json`, import.meta.url);
  return JSON.parse(readFileSync(url, "utf8"));
}

/** Woodridge → Denver, the first preset in the chooser: what most demo tests run. */
export const FIRST_DEMO = {
  id: "woodridge-denver",
  ...DEMO_REPLAYS["woodridge-denver"],
  plan: demoReplayFile("woodridge-denver").plan,
} as const;

function isReplay(url: string): boolean {
  return new URL(url).pathname.startsWith("/demo-replays/");
}

/** Resolves with the Trip plan of the next recording the page fetches. */
export function nextDemoPlan(page: Page): Promise<PlanResponse> {
  return page
    .waitForResponse((response: Response) => isReplay(response.url()))
    .then(async (response) => {
      expect(response.status()).toBe(200);
      const file: { plan: PlanResponse } = await response.json();
      return file.plan;
    });
}

/**
 * Every backend request the page sends from now on, as "METHOD /path", except the
 * health check (it only wakes the server, and spends no forecast quota). A demo sends none.
 */
export function recordBackendRequests(page: Page): string[] {
  const sent: string[] = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith("/api/") && pathname !== "/api/health") {
      sent.push(`${request.method()} ${pathname}`);
    }
  });
  return sent;
}

/** Every recording the page fetches from now on, by path. */
export function recordReplayFetches(page: Page): string[] {
  const fetched: string[] = [];
  page.on("request", (request) => {
    if (isReplay(request.url())) fetched.push(new URL(request.url()).pathname);
  });
  return fetched;
}
