import { describe, expect, it } from "vitest";

import { HOLD_MS, IDLE, press, progressOf, release, tick } from "./hold.js";
import { slideDecides, slideProgress } from "./slide.js";

describe("hold to decide", () => {
  it("grows while held and is done at about a second", () => {
    let hold = press(IDLE, 1000);
    hold = tick(hold, 1500);
    expect(progressOf(hold)).toBeCloseTo(0.5);
    hold = tick(hold, 1000 + HOLD_MS - 1);
    expect(hold.kind).toBe("holding");
    hold = tick(hold, 1000 + HOLD_MS);
    expect(hold).toEqual({ kind: "done" });
    expect(progressOf(hold)).toBe(1);
  });

  it("letting go before the end cancels", () => {
    const hold = release(tick(press(IDLE, 0), 900));
    expect(hold).toEqual({ kind: "cancelled" });
    expect(progressOf(hold)).toBe(0);
  });

  it("a hold that is done stays done when let go", () => {
    const done = tick(press(IDLE, 0), HOLD_MS);
    expect(release(done)).toEqual({ kind: "done" });
    expect(press(done, 5000)).toEqual({ kind: "done" });
  });

  it("a repeated press (a key held down) does not restart the hold", () => {
    const held = tick(press(IDLE, 0), 600);
    expect(press(held, 600)).toBe(held);
  });

  it("can start again after a cancel", () => {
    const again = press(release(press(IDLE, 0)), 2000);
    expect(again).toEqual({ kind: "holding", since: 2000, progress: 0 });
  });

  it("time only moves a hold that is held", () => {
    expect(tick(IDLE, 99_999)).toBe(IDLE);
    expect(progressOf(tick(press(IDLE, 50), 0))).toBe(0);
  });
});

describe("slide to decide", () => {
  it("measures the drag along the track, kept in 0..1", () => {
    expect(slideProgress(150, 300)).toBe(0.5);
    expect(slideProgress(-20, 300)).toBe(0);
    expect(slideProgress(400, 300)).toBe(1);
    expect(slideProgress(10, 0)).toBe(0);
  });

  it("decides only near the end of the track", () => {
    expect(slideDecides(0.89)).toBe(false);
    expect(slideDecides(0.9)).toBe(true);
  });
});
