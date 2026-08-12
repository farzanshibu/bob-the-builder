import { promises as fs } from "fs";
import path from "path";
import { randomUUID } from "crypto";

/**
 * Local disk storage. Swap the four functions below for an S3 client to move to
 * object storage without touching the callers.
 */
const ROOT = path.resolve(process.env.STORAGE_DIR || "./storage");

function resolveKey(key: string) {
  const full = path.resolve(ROOT, key);
  if (!full.startsWith(ROOT)) throw new Error("Storage key escapes the storage root");
  return full;
}

export async function putFile(prefix: string, filename: string, data: Buffer): Promise<string> {
  const safe = filename.replace(/[^a-zA-Z0-9._-]/g, "_");
  const key = path.posix.join(prefix, `${randomUUID()}-${safe}`);
  const full = resolveKey(key);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, data);
  return key;
}

export async function getFile(key: string): Promise<Buffer> {
  return fs.readFile(resolveKey(key));
}

export async function deleteFile(key: string): Promise<void> {
  await fs.rm(resolveKey(key), { force: true });
}

export function absolutePath(key: string): string {
  return resolveKey(key);
}

export async function ensureStorage(): Promise<void> {
  await fs.mkdir(path.join(ROOT, "uploads"), { recursive: true });
  await fs.mkdir(path.join(ROOT, "generated"), { recursive: true });
}
