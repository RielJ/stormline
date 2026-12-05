import { expect, test, vi } from "vitest";

import {
  ambientMode,
  currentAmbientFade,
  fadeAmbient,
  onAmbientFade,
  type AmbientMode,
} from "./ambient-control.ts";

test("the planner's state picks what the ambient layer shows", () => {
  const cases: [Parameters<typeof ambientMode>[0], AmbientMode][] = [
    [{ status: "idle", planShown: false, draftOpen: false, phase: "idle" }, "idle"],
    [{ status: "planning", planShown: false, draftOpen: false, phase: "idle" }, "off"],
    [{ status: "planned", planShown: true, draftOpen: false, phase: "idle" }, "static"],
    [{ status: "planned", planShown: true, draftOpen: false, phase: "playing" }, "off"],
    [{ status: "planned", planShown: true, draftOpen: false, phase: "intro" }, "off"],
    [{ status: "planned", planShown: true, draftOpen: false, phase: "outro" }, "off"],
    // The open Trip editor hides the Trip plan, so the map is idle again.
    [{ status: "planned", planShown: false, draftOpen: true, phase: "idle" }, "idle"],
    [{ status: "failed", planShown: false, draftOpen: false, phase: "idle" }, "idle"],
    [{ status: "failed", planShown: true, draftOpen: false, phase: "idle" }, "static"],
  ];
  for (const [input, mode] of cases) expect(ambientMode(input), JSON.stringify(input)).toBe(mode);
});

test("fadeAmbient reaches every listener and is remembered", () => {
  const listener = vi.fn();
  const stop = onAmbientFade(listener);
  fadeAmbient({ to: "hidden", durationMs: 300 });
  expect(listener).toHaveBeenCalledWith({ to: "hidden", durationMs: 300 });
  expect(currentAmbientFade()).toEqual({ to: "hidden", durationMs: 300 });
  stop();
  fadeAmbient({ to: "shown", durationMs: 0 });
  expect(listener).toHaveBeenCalledTimes(1);
  expect(currentAmbientFade().to).toBe("shown");
});
