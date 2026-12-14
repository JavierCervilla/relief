/**
 * Adversarial pass on RELE-22, round 1: probes the GitHub adapters held at 990fae5, kept as gates. The
 * promise: the token goes only in the `authorization` header of requests to the API, never in an error
 * or a redirect; every call is aborted past its own limit, its body included; an artifact's zip is read
 * as untrusted bytes, and zip64, encryption or a size it lies about is null, never a throw.
 *
 * Where the repo's own tests use a fake `fetch`, these use Node's real one against a local server: a
 * fake cannot show that `redirect: "manual"` hands back the 302 and its Location, or that the time
 * limit still holds once the headers came and the body stalls.
 */

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { deflateRawSync } from "node:zlib";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { GithubApi } from "../../../../src/desk/github/api.js";
import { readZipEntry } from "../../../../src/desk/github/zip.js";

const TOKEN = "ghs_0123456789abcdefghijABCDEFGHIJ";
const REPORT = '{"schema":"relevo.judge-report/v1","t":"ñ"}';

interface ZipShape {
  flags?: number;
  compressedOverride?: number;
  /** Local header sizes zeroed and bit 3 set, as a streaming writer (upload-artifact's) leaves them. */
  descriptor?: boolean;
}

function zipOf(name: string, text: string, shape: ZipShape = {}): Buffer {
  const data = Buffer.from(text, "utf8");
  const packed = deflateRawSync(data);
  const fileName = Buffer.from(name, "utf8");
  const flags = (shape.flags ?? 0) | (shape.descriptor === true ? 8 : 0);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(flags, 6);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(shape.descriptor === true ? 0 : packed.length, 18);
  local.writeUInt32LE(shape.descriptor === true ? 0 : data.length, 22);
  local.writeUInt16LE(fileName.length, 26);
  const descriptor = Buffer.alloc(shape.descriptor === true ? 16 : 0);
  if (shape.descriptor === true) {
    descriptor.writeUInt32LE(0x08074b50, 0);
    descriptor.writeUInt32LE(packed.length, 8);
    descriptor.writeUInt32LE(data.length, 12);
  }
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(flags, 8);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(shape.compressedOverride ?? packed.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(fileName.length, 28);
  const body = Buffer.concat([local, fileName, packed, descriptor]);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + fileName.length, 12);
  end.writeUInt32LE(body.length, 16);
  return Buffer.concat([body, central, fileName, end]);
}

describe("A6 · the artifact zip, untrusted", () => {
  it("a streaming writer's zip (bit 3, sizes only in the central directory) is read", () => {
    expect(readZipEntry(zipOf("report.json", REPORT, { descriptor: true }), "report.json", 4096)).toBe(REPORT);
  });

  it("an entry flagged encrypted is null", () => {
    expect(readZipEntry(zipOf("report.json", REPORT, { flags: 1 }), "report.json", 4096)).toBeNull();
  });

  it("an entry whose compressed size is zip64's 0xffffffff is null (the bounds check), never a read past the buffer", () => {
    expect(readZipEntry(zipOf("report.json", REPORT, { compressedOverride: 0xffffffff }), "report.json", 4096)).toBeNull();
  });

  it("a report under a directory is not the report", () => {
    expect(readZipEntry(zipOf("out/report.json", REPORT), "report.json", 4096)).toBeNull();
  });
});

describe("A3 · Node's real fetch against a local server", () => {
  let server: Server;
  let base = "";
  const secondCall: Array<Record<string, string>> = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === "/stall-body") {
        res.writeHead(200, { "content-type": "application/json" });
        res.write('{"check_runs":');
        return;
      }
      if (req.url === "/to-http") {
        res.writeHead(302, { location: `${base}/blob?sig=secret` }).end();
        return;
      }
      if (req.url === "/to-storage") {
        // On GitHub's artifact storage: since RELE-56 a redirect anywhere else throws.
        res.writeHead(302, { location: "https://productionresultssa0.blob.core.windows.net/blob?sig=secret" }).end();
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });

  /** The real fetch for the local server; any https request is recorded and answered with a zip. */
  const realThenRecord = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    if (url.startsWith(base)) return fetch(url, init);
    secondCall.push({ ...(init?.headers as Record<string, string>) });
    return new Response(zipOf("report.json", REPORT));
  };

  it("a body that stalls after the headers is cut at the call's limit, and the error names no token", async () => {
    const api = new GithubApi({ token: TOKEN, timeoutMs: 200 });
    const started = Date.now();
    const error = await api.json(await api.get(`${base}/stall-body`), "check runs").then(() => null, (e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(String((error as Error).message) + String((error as Error).stack)).not.toContain(TOKEN);
  });

  it("the artifact redirect comes back as a 302 with its Location, and storage never gets the token", async () => {
    const api = new GithubApi({ token: TOKEN, fetch: realThenRecord });
    const zip = await api.download(`${base}/to-storage`, 4096, "artifact");
    expect(zip === null ? null : readZipEntry(zip, "report.json", 4096)).toBe(REPORT);
    expect(secondCall).toHaveLength(1);
    expect(secondCall[0]?.authorization).toBeUndefined();
  });

  it("a redirect to plain http throws without following it, and the error names neither token nor URL", async () => {
    const api = new GithubApi({ token: TOKEN });
    const error = await api.download(`${base}/to-http`, 4096, "artifact").then(() => null, (e: unknown) => e as Error);
    expect(error?.message).toBe("github: artifact: a redirect that is not https");
  });
});
