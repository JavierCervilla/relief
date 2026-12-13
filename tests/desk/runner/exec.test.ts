import { describe, expect, it } from "vitest";

import { SpawnExecPort, type ExecOptions } from "../../../src/desk/runner/exec.js";

const port = new SpawnExecPort();
const env: Record<string, string> = { PATH: process.env.PATH ?? "" };
const opts = { env, timeoutMs: 10_000, maxOutputBytes: 1024 };
const node = (code: string, o: ExecOptions = opts) => port.exec(process.execPath, ["-e", code], o);

describe("SpawnExecPort", () => {
  it("returns the exit code and stdout with stderr", async () => {
    const r = await node("process.stdout.write('a');process.stderr.write('b');process.exit(3)");
    expect(r.exitCode).toBe(3);
    expect([...r.output].sort().join("")).toBe("ab");
    expect(r).toMatchObject({ truncated: false, timedOut: false, error: null });
  });

  it("keeps at most maxOutputBytes and says it cut", async () => {
    const r = await node("process.stdout.write('x'.repeat(100000))");
    expect(r.output).toBe("x".repeat(1024));
    expect(r.truncated).toBe(true);
    expect(r.exitCode).toBe(0);
  });

  it("kills a process past its timeout: no exit code", async () => {
    const started = Date.now();
    const r = await node("setInterval(() => {}, 1000)", { ...opts, timeoutMs: 300 });
    expect(r.timedOut).toBe(true);
    expect(r.exitCode).toBeNull();
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it("reports a program that cannot start, without throwing", async () => {
    const r = await port.exec("/nonexistent/relevo-bin", [], opts);
    expect(r.exitCode).toBeNull();
    expect(r.error).toMatch(/ENOENT/);
  });

  it("passes arguments verbatim, never through a shell", async () => {
    const literal = await port.exec(
      process.execPath,
      ["-e", "process.stdout.write(process.argv[1])", "$(echo hi); `id`"],
      opts,
    );
    expect(literal.output).toBe("$(echo hi); `id`");
  });

  it("passes only the env it is given", async () => {
    const r = await node("process.stdout.write(Object.keys(process.env).join(','))", {
      ...opts,
      env: { PATH: env.PATH ?? "", ONLY: "1" },
    });
    expect(r.output.split(",").sort()).toEqual(["ONLY", "PATH"]);
  });
});

describe("SpawnExecPort watch", () => {
  const watch = /JavaScript heap out of memory/;

  it("sees a match in the bytes it dropped past the cap", async () => {
    const r = await node(
      "process.stdout.write('x'.repeat(100000));" +
        "process.stderr.write('JavaScript heap out of memory')",
      { ...opts, watch },
    );
    expect(r.truncated).toBe(true);
    expect(r.output).not.toContain("heap");
    expect(r.watched).toBe("JavaScript heap out of memory");
  });

  it("sees a match split across two writes of the same stream", async () => {
    const r = await node(
      "process.stderr.write('JavaScript heap ');" +
        "setTimeout(() => process.stderr.write('out of memory'), 50)",
      { ...opts, watch },
    );
    expect(r.watched).toBe("JavaScript heap out of memory");
  });

  it("has no match when nothing printed one", async () => {
    const r = await node("process.stdout.write('ok')", { ...opts, watch });
    expect(r.watched).toBeUndefined();
  });
});
