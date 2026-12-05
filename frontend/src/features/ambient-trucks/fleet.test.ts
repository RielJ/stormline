import { expect, test } from "vitest";

import { between, createRandom, INTERSTATES, TONES } from "./fleet.ts";

test("a seed always gives the same random sequence", () => {
  const draw = (seed: number) => {
    const random = createRandom(seed);
    return Array.from({ length: 20 }, random);
  };
  expect(draw(42)).toEqual(draw(42));
  expect(draw(42)).not.toEqual(draw(43));
  for (const value of draw(7)) {
    expect(value).toBeGreaterThanOrEqual(0);
    expect(value).toBeLessThan(1);
  }
});

test("between stays inside its range", () => {
  const random = createRandom(1);
  for (let i = 0; i < 200; i++) {
    const value = between(random, [12000, 20000]);
    expect(value).toBeGreaterThanOrEqual(12000);
    expect(value).toBeLessThan(20000);
  }
});

test("every interstate is a real line inside the continental US", () => {
  for (const line of Object.values(INTERSTATES)) {
    expect(line.length).toBeGreaterThanOrEqual(2);
    for (const [lon, lat] of line) {
      expect(lon).toBeGreaterThan(-125);
      expect(lon).toBeLessThan(-66);
      expect(lat).toBeGreaterThan(24);
      expect(lat).toBeLessThan(50);
    }
  }
});

test("the palette is small and restrained", () => {
  expect(TONES.length).toBeGreaterThanOrEqual(2);
  expect(TONES.length).toBeLessThanOrEqual(5);
  expect(new Set(TONES).size).toBe(TONES.length);
});
