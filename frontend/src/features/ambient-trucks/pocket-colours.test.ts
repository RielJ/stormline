import { expect, test } from "vitest";

import { RISK_STYLES } from "@/features/risk/risk-style";

import { POCKET_COLOURS } from "./pocket-colours.ts";

test("pocket colours are the Risk colours, Low to No Travel", () => {
  const levels = ["low", "moderate", "high", "severe", "no_travel"] as const;
  expect(POCKET_COLOURS).toEqual(levels.map((level) => RISK_STYLES[level].color.slice(0, 3)));
});
