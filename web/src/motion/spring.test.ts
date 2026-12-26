import { describe, expect, it } from "vitest";

import { landing, settled, springStep, type Motion } from "./spring.js";

function run(from: Motion, to: number): number[] {
  const seen = [from.x];
  let motion = from;
  for (let i = 0; i < 240 && !settled(motion, to); i += 1) {
    motion = springStep(motion, to, 1 / 60);
    seen.push(motion.x);
  }
  return seen;
}

describe("the spring", () => {
  it("arrives, and from rest never goes past the end", () => {
    const seen = run({ x: 390, v: 0 }, 0);
    expect(seen.at(-1)).toBeCloseTo(0, 0);
    expect(Math.min(...seen)).toBeGreaterThan(-0.5);
  });

  it("starts at the finger's speed", () => {
    const still = springStep({ x: 100, v: 0 }, 390, 1 / 60).x;
    const thrown = springStep({ x: 100, v: 900 }, 390, 1 / 60).x;
    expect(thrown).toBeGreaterThan(still);
  });

  it("a long frame does not throw it away", () => {
    const { x } = springStep({ x: 390, v: 0 }, 0, 5);
    expect(x).toBeGreaterThan(0);
    expect(x).toBeLessThan(390);
  });
});

describe("where a flick lands", () => {
  it("goes on in the direction of the finger", () => {
    expect(landing(100, 0)).toBe(100);
    expect(landing(100, 1000)).toBeCloseTo(199, 0);
    expect(landing(100, -1000)).toBeCloseTo(1, 0);
  });
});
