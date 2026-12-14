/**
 * One file out of a GitHub Actions artifact (a zip), read as untrusted bytes: the central directory
 * is found from the end, every offset and size is checked against the buffer, only `stored` and
 * `deflate` are read, and the file is inflated under a cap. Anything else (encryption, a size it
 * lies about, bytes that are not UTF-8) is null: no report, never a throw. Zip64 is not followed: its
 * 0xffffffff size marker runs past any buffer this reader takes, so the bounds check makes it null.
 */

import { inflateRawSync } from "node:zlib";

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
/** The end record (22 bytes) plus the longest comment it may carry. */
const EOCD_SEARCH = 22 + 0xffff;

interface Entry {
  method: number;
  flags: number;
  compressed: number;
  size: number;
  local: number;
}

function endRecord(buf: Buffer): number | null {
  const from = Math.max(0, buf.length - EOCD_SEARCH);
  for (let at = buf.length - 22; at >= from; at--) {
    if (buf.readUInt32LE(at) === EOCD) return at;
  }
  return null;
}

function findEntry(buf: Buffer, name: string): Entry | null {
  const end = endRecord(buf);
  if (end === null) return null;
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  for (let i = 0; i < count; i++) {
    if (at + 46 > buf.length || buf.readUInt32LE(at) !== CENTRAL) return null;
    const nameLength = buf.readUInt16LE(at + 28);
    const next = at + 46 + nameLength + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
    if (next > buf.length) return null;
    if (buf.toString("utf8", at + 46, at + 46 + nameLength) === name) {
      return {
        flags: buf.readUInt16LE(at + 8),
        method: buf.readUInt16LE(at + 10),
        compressed: buf.readUInt32LE(at + 20),
        size: buf.readUInt32LE(at + 24),
        local: buf.readUInt32LE(at + 42),
      };
    }
    at = next;
  }
  return null;
}

function inflated(data: Buffer, entry: Entry, max: number): Buffer | null {
  if (entry.method === 0) return data;
  if (entry.method !== 8) return null;
  try {
    return inflateRawSync(data, { maxOutputLength: max });
  } catch {
    return null;
  }
}

/** The text of `name` in `zip`, or null when it is missing, over `max` bytes or unreadable. */
export function readZipEntry(zip: Uint8Array, name: string, max: number): string | null {
  const buf = Buffer.from(zip.buffer, zip.byteOffset, zip.byteLength);
  if (buf.length < 22) return null;
  const entry = findEntry(buf, name);
  // Bit 0: encrypted.
  if (entry === null || (entry.flags & 1) !== 0 || entry.size > max) return null;
  const { local } = entry;
  if (local + 30 > buf.length || buf.readUInt32LE(local) !== LOCAL) return null;
  const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
  if (start + entry.compressed > buf.length) return null;
  const out = inflated(buf.subarray(start, start + entry.compressed), entry, max);
  if (out?.length !== entry.size) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(out);
  } catch {
    return null;
  }
}
