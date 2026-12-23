import "server-only";
import { randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { access, constants, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { needsSetting } from "@/lib/hosted";
import { MAX_FILE_BYTES } from "@/lib/labels";
import { UserError } from "./errors";

/** Files are saved in one folder: .data/files here, or the host's lasting disk (FILES_DIR) online. */
const folder = () => path.resolve(/*turbopackIgnore: true*/ process.env.FILES_DIR || path.join(process.cwd(), ".data", "files"));

function fileAt(key: string): string {
  if (!/^[0-9a-f-]{36}$/.test(key)) throw new Error("Bad storage key");
  return path.join(/*turbopackIgnore: true*/ folder(), key);
}

export async function checkStorage(): Promise<void> {
  needsSetting("FILES_DIR");
  await mkdir(folder(), { recursive: true });
  await access(folder(), constants.W_OK);
}

export const tooLarge = () => new UserError("Files can be up to 25 MB. Make this one smaller, then try again.");

/** Stops as soon as the limit is passed, whatever size the browser claimed. */
export async function saveFile(body: ReadableStream<Uint8Array>): Promise<{ key: string; size: number }> {
  const key = randomUUID();
  await checkStorage();
  let size = 0;
  const limit = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      size += chunk.length;
      done(size > MAX_FILE_BYTES ? tooLarge() : null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(body as Parameters<typeof Readable.fromWeb>[0]), limit, createWriteStream(/*turbopackIgnore: true*/ fileAt(key), { flags: "wx" }));
  } catch (error) {
    await removeFile(key);
    throw error;
  }
  return { key, size };
}

export const readFile = (key: string) => Readable.toWeb(createReadStream(/*turbopackIgnore: true*/ fileAt(key))) as ReadableStream<Uint8Array>;
export const removeFile = (key: string) => rm(fileAt(key), { force: true });
