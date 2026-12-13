import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { takeSlot } from "../../../src/desk/runner/cache-slots.js";

let cacheDir = "";
let n = 0;
const makeTmp = () => Promise.resolve(join(cacheDir, `.tmp-${n++}`));

beforeEach(() => {
  cacheDir = mkdtempSync(join(tmpdir(), "desk-slots-"));
});
afterEach(() => rmSync(cacheDir, { recursive: true, force: true }));

describe("takeSlot", () => {
  it("counts a key already installing once: a second install of it fits", async () => {
    const first = await takeSlot(cacheDir, "k", 1, makeTmp);
    const second = await takeSlot(cacheDir, "k", 1, makeTmp);
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    first?.release();
    second?.release();
  });

  it("counts a key already in the cache once", async () => {
    mkdirSync(join(cacheDir, "k"));
    const slot = await takeSlot(cacheDir, "k", 1, makeTmp);
    expect(slot).not.toBeNull();
    slot?.release();
  });

  it("refuses a new key when the entries and the installs in flight fill max", async () => {
    mkdirSync(join(cacheDir, "a"));
    const b = await takeSlot(cacheDir, "b", 2, makeTmp);
    expect(b).not.toBeNull();
    expect(await takeSlot(cacheDir, "c", 2, makeTmp)).toBeNull();
    b?.release();
    expect(await takeSlot(cacheDir, "c", 2, makeTmp)).not.toBeNull();
  });
});
