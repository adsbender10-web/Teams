import "server-only";
import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { access, constants, mkdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { needsSetting } from "@/lib/hosted";
import { MAX_FILE_BYTES, MAX_PARTS } from "@/lib/labels";
import { NotFoundError, UserError } from "./errors";

/** Where the bytes are kept. A name is written once and never changed. */
type Store = {
  check(): Promise<void>;
  save(name: string, bytes: Uint8Array): Promise<void>;
  /** Null when there is nothing with that name. */
  size(name: string): Promise<number | null>;
  read(name: string): Promise<ReadableStream<Uint8Array>>;
  remove(names: string[]): Promise<void>;
};

/** One folder: .data/files here, or the host's lasting disk (FILES_DIR). */
const folder = () => path.resolve(/*turbopackIgnore: true*/ process.env.FILES_DIR || path.join(process.cwd(), ".data", "files"));
const at = (name: string) => path.join(/*turbopackIgnore: true*/ folder(), name);
const disk: Store = {
  async check() {
    needsSetting("FILES_DIR");
    await mkdir(folder(), { recursive: true });
    await access(folder(), constants.W_OK);
  },
  async save(name, bytes) {
    await disk.check();
    try {
      await writeFile(/*turbopackIgnore: true*/ at(name), bytes, { flag: "wx" });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") await disk.remove([name]);
      throw error;
    }
  },
  size: (name) => stat(/*turbopackIgnore: true*/ at(name)).then((s) => s.size, () => null),
  read: async (name) => Readable.toWeb(createReadStream(/*turbopackIgnore: true*/ at(name))) as ReadableStream<Uint8Array>,
  remove: async (names) => { await Promise.all(names.map((name) => rm(at(name), { force: true }))); },
};

/** Vercel has no lasting disk, so files go to its private Blob storage, which only this server can open. */
const blob: Store = {
  // Asking the store itself uses up a monthly allowance, and anyone can open /api/health. Having the key is what can go wrong.
  async check() { if (!inBlobStore()) throw new Error("No Blob store is connected."); },
  async save(name, bytes) {
    await (await import("@vercel/blob")).put(name, Buffer.from(bytes), { access: "private", contentType: "application/octet-stream" });
  },
  async size(name) {
    const { BlobNotFoundError, head } = await import("@vercel/blob");
    try {
      return (await head(name)).size;
    } catch (error) {
      if (error instanceof BlobNotFoundError) return null;
      throw error;
    }
  },
  async read(name) {
    const found = await (await import("@vercel/blob")).get(name, { access: "private", useCache: false }); // A deleted file must not linger in a cache.
    if (found?.statusCode !== 200) throw new Error("A stored file is missing.");
    return found.stream;
  },
  async remove(names) { await (await import("@vercel/blob")).del(names); },
};
export const inBlobStore = () => Boolean(process.env.BLOB_STORE_ID || process.env.BLOB_READ_WRITE_TOKEN);
const store = () => inBlobStore() ? blob : disk;

export const checkStorage = () => store().check();
export const tooLarge = () => new UserError("Files can be up to 25 MB. Make this one smaller, then try again.");

/** Big files arrive in parts, because some hosts refuse large requests. Such a key ends in the number of parts: "<id>.3". */
const KEY = /^[0-9a-f-]{36}(?:\.([2-9]|[1-9]\d))?$/;
function namesOf(key: string): string[] {
  const match = KEY.exec(key);
  if (!match) throw new Error("Bad storage key");
  return match[1] ? Array.from({ length: Number(match[1]) }, (_, i) => `${key}-${i}`) : [key];
}

/** The first part gets a new key, and the others bring it back. Only the person uploading ever learns it. */
export type Part = { index: number; count: number; key?: string };

/** Reads one part, and stops as soon as the limit is passed, whatever size the browser claimed. Nothing is stored yet. */
export async function receive(body: ReadableStream<Uint8Array>, part: Part = { index: 0, count: 1 }) {
  const { index, count } = part;
  if (!Number.isInteger(count) || count < 1 || count > MAX_PARTS || !Number.isInteger(index) || index < 0 || index >= count) throw new NotFoundError();
  const key = index === 0 ? `${randomUUID()}${count > 1 ? `.${count}` : ""}` : part.key ?? "";
  if (!KEY.test(key) || (index > 0 && !key.endsWith(`.${count}`))) throw new NotFoundError();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    if (size > MAX_FILE_BYTES) throw tooLarge();
    chunks.push(chunk);
  }
  return { key, index, bytes: size, save: () => store().save(namesOf(key)[index]!, Buffer.concat(chunks)) };
}

/** The whole file's size, or null if a part never arrived. */
export async function sizeOf(key: string): Promise<number | null> {
  const sizes = await Promise.all(namesOf(key).map((name) => store().size(name)));
  return sizes.reduce((sum, size) => sum === null || size === null ? null : sum + size, 0 as number | null);
}

/** Opens the first part before answering, so a missing file is an error and not a broken download. */
export async function readFile(key: string): Promise<ReadableStream<Uint8Array>> {
  const [first, ...rest] = namesOf(key);
  const start = await store().read(first!);
  if (!rest.length) return start;
  return Readable.toWeb(Readable.from((async function* () {
    yield* start as unknown as AsyncIterable<Uint8Array>;
    for (const name of rest) yield* await store().read(name) as unknown as AsyncIterable<Uint8Array>;
  })(), { objectMode: false })) as ReadableStream<Uint8Array>;
}
export const removeFile = (key: string) => store().remove(namesOf(key));

/** Copies of the database, kept next to the files. Named by day, so they can be found when the database itself is gone. */
const backupName = (day: string) => `backup-${day}.json.gz`;
export async function saveBackup(day: string, bytes: Uint8Array): Promise<void> {
  await store().remove([backupName(day)]); // Left by a try that broke off.
  await store().save(backupName(day), bytes);
}
export const removeBackups = (days: string[]) => store().remove(days.map(backupName));
