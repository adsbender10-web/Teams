import { readdir, rm } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "@/db";
import { documents, uploads, versions, workspaces } from "@/db/schema";
import { fileSize, MAX_FILE_BYTES, MB } from "@/lib/labels";
import type { Viewer } from "@/server/accounts";
import { history } from "@/server/activity";
import { deleteDocument, listDocuments, upload, uploadPart } from "@/server/documents";
import { NotFoundError, UserError } from "@/server/errors";
import { inbox } from "@/server/notices";
import { setSwitch } from "@/server/people";
import { clearUnfinished, setStorageLimit, storageOf, totalLimit } from "@/server/room";
import { archiveWorkspace } from "@/server/workspaces";
import { agency, file } from "./setup";

const hidden = (p: Promise<unknown>) => expect(p).rejects.toBeInstanceOf(NotFoundError);
const refused = async (p: Promise<unknown>, words: RegExp) => { await expect(p).rejects.toBeInstanceOf(UserError); await expect(p).rejects.toThrow(words); };
const bytes = (n: number) => new Uint8Array(n);
/** A folder of its own, so tests running at the same time don't change the count. */
const FOLDER = ".data/test-files-storage";
const stored = async () => (await readdir(FOLDER).catch(() => [])).length;

let a: Awaited<ReturnType<typeof agency>>;
beforeEach(async () => { vi.stubEnv("FILES_DIR", FOLDER); a = await agency(); });
afterAll(() => rm(FOLDER, { recursive: true, force: true }));
afterEach(() => { vi.unstubAllEnvs(); });

/** Pretends the client already has this much, without writing it anywhere. */
async function fill(workspaceId: string, size: number) {
  const db = await getDb();
  const [doc] = await db.insert(documents).values({ workspaceId, name: "Old.zip" }).returning();
  await db.insert(versions).values({ documentId: doc!.id, number: 1, storageKey: crypto.randomUUID(), fileName: "Old.zip", size, uploadedBy: a.owner.id });
  return doc!.id;
}
const used = async (who: Viewer, id: string) => (await storageOf(who, id)).used;
const everything = async () => (await storageOf(a.owner, a.ralvon.id)).everyone!.used;

describe("one client's limit", () => {
  it("counts every version, and gives the room back when a file is deleted", async () => {
    const id = await upload(a.owner, a.ralvon.id, file("Plan.txt", bytes(1000)));
    await upload(a.ralvon.client, a.ralvon.id, { ...file("Plan.txt", bytes(500)), documentId: id });
    expect(await storageOf(a.ralvon.client, a.ralvon.id)).toMatchObject({ used: 1500, limit: 250 * MB, everyone: null });
    expect(await used(a.owner, a.kite.id)).toBe(0);
    await deleteDocument(a.owner, id);
    expect(await used(a.owner, a.ralvon.id)).toBe(0);
  });

  it("lets a file in that just fits, and refuses one byte more without storing it", async () => {
    await fill(a.ralvon.id, 250 * MB - 100);
    const before = await stored();
    await refused(upload(a.ralvon.client, a.ralvon.id, file("a.txt", bytes(101))), /only room for 100 bytes more\. Ask Atul/);
    expect(await stored()).toBe(before);
    const id = await upload(a.ralvon.client, a.ralvon.id, file("a.txt", bytes(100)));
    await refused(upload(a.owner, a.ralvon.id, file("b.txt", "x")), /no room left.*Raise the limit/);
    await refused(upload(a.ekansh, a.ralvon.id, { ...file("a.txt", "x"), documentId: id }), /Ask Atul/); // New versions count too.
    await upload(a.owner, a.kite.id, file("b.txt", "x")); // Other clients carry on.
    await deleteDocument(a.owner, id);
    await upload(a.ralvon.client, a.ralvon.id, file("b.txt", "x"));
  });

  it("never lets two files share the last space", async () => {
    await fill(a.ralvon.id, 250 * MB - 100);
    for (let round = 0; round < 6; round++) { // Whether they get in each other's way is luck, so try a few times.
      const tries = await Promise.allSettled([1, 2, 3, 4].map((n) => upload(a.owner, a.ralvon.id, file(`${n}.txt`, bytes(60)))));
      const stored = tries.filter((t) => t.status === "fulfilled");
      expect(stored).toHaveLength(1);
      expect(await used(a.owner, a.ralvon.id)).toBe(250 * MB - 40);
      await deleteDocument(a.owner, stored[0]!.value);
    }
  });

  it("is only for the owner to change, to one of the sizes", async () => {
    for (const who of [a.ekansh, a.ralvon.client, (await agency("Other")).owner]) await hidden(setStorageLimit(who, a.ralvon.id, "500"));
    for (const wrong of ["-5", "0", "123", "lots", ""]) await refused(setStorageLimit(a.owner, a.ralvon.id, wrong), /./);
    await setStorageLimit(a.owner, a.ralvon.id, "500");
    expect((await storageOf(a.owner, a.ralvon.id)).limit).toBe(500 * MB);
    expect((await storageOf(a.owner, a.kite.id)).limit).toBe(250 * MB);
    expect((await history(a.owner, a.ralvon.id)).items[0]).toMatchObject({ kind: "storage.set", detail: "500 MB" });
  });

  it("can go below what is used, which keeps every file but stops new ones", async () => {
    await fill(a.ralvon.id, 200 * MB);
    await setStorageLimit(a.owner, a.ralvon.id, "100");
    expect(await listDocuments(a.ralvon.client, a.ralvon.id)).toHaveLength(1);
    await refused(upload(a.owner, a.ralvon.id, file("a.txt")), /no room left/);
    await setStorageLimit(a.owner, a.ralvon.id, "250");
    await upload(a.owner, a.ralvon.id, file("a.txt"));
  });

  it("is shown to whoever can open Documents, and nobody else", async () => {
    await setSwitch(a.owner, a.ralvon.id, a.ekansh.id, "documents", false);
    await hidden(storageOf(a.ekansh, a.ralvon.id));
    await hidden(storageOf(a.kite.client, a.ralvon.id));
    expect((await storageOf(a.ashutosh, a.ralvon.id)).everyone).toBeNull();
    expect((await storageOf(a.owner, a.ralvon.id)).everyone).not.toBeNull();
  });

  it("tells the owner once when it is nearly full, and takes that back once there is room", async () => {
    const warnings = async () => (await inbox(a.owner)).filter((n) => n.title === "ralvon’s storage is almost full");
    await fill(a.ralvon.id, 225 * MB - 10);
    await upload(a.ralvon.client, a.ralvon.id, file("a.txt", bytes(5)));
    expect(await warnings()).toHaveLength(0);
    await upload(a.ralvon.client, a.ralvon.id, file("b.txt", bytes(5)));
    await upload(a.ralvon.client, a.ralvon.id, file("c.txt", bytes(5)));
    expect(await warnings()).toHaveLength(1);
    expect((await inbox(a.ralvon.client)).some((n) => n.title.includes("storage"))).toBe(false);
    expect((await inbox(a.ekansh)).some((n) => n.title.includes("storage"))).toBe(false);
    await setStorageLimit(a.owner, a.ralvon.id, "500");
    expect(await warnings()).toHaveLength(0);
  });
});

describe("files that arrive in parts", () => {
  const part = (index: number, size: number, key?: string, count = 3, whole?: number) => ({ ...file("big.bin", bytes(size)), part: { index, count, key }, whole });

  it("take up room while they arrive, and are counted once when done", async () => {
    const key = await uploadPart(a.owner, a.ralvon.id, part(0, 100));
    expect(await used(a.owner, a.ralvon.id)).toBe(100);
    await uploadPart(a.owner, a.ralvon.id, part(1, 100, key));
    await upload(a.owner, a.ralvon.id, part(2, 50, key));
    expect(await used(a.owner, a.ralvon.id)).toBe(250);
    expect(await (await getDb()).select().from(uploads).where(eq(uploads.key, key))).toEqual([]);
  });

  it("are refused at the first part when the whole file can't fit", async () => {
    await fill(a.ralvon.id, 250 * MB - 200);
    const before = await stored();
    await refused(uploadPart(a.owner, a.ralvon.id, part(0, 100, undefined, 3, 250)), /only room for 200 bytes/);
    expect(await stored()).toBe(before);
  });

  it("leave nothing behind when the browser lied about the size", async () => {
    await fill(a.ralvon.id, 250 * MB - 150);
    const before = await stored();
    const key = await uploadPart(a.owner, a.ralvon.id, part(0, 100, undefined, 3, 1));
    await refused(uploadPart(a.owner, a.ralvon.id, part(1, 100, key)), /only room for/);
    expect(await stored()).toBe(before);
    expect(await used(a.owner, a.ralvon.id)).toBe(250 * MB - 150);
  });

  it("stop at 25 MB, not only at the end", async () => {
    const before = await stored();
    const key = await uploadPart(a.owner, a.ralvon.id, part(0, MAX_FILE_BYTES));
    await refused(uploadPart(a.owner, a.ralvon.id, part(1, 1, key)), /25 MB/);
    expect(await stored()).toBe(before);
  });

  it("can't be added to by anyone else, or moved to another client", async () => {
    const key = await uploadPart(a.owner, a.ralvon.id, part(0, 10));
    await hidden(uploadPart(a.ekansh, a.ralvon.id, part(1, 10, key)));
    await hidden(uploadPart(a.owner, a.kite.id, part(1, 10, key)));
    await hidden(uploadPart(a.owner, a.ralvon.id, part(1, 10, `${crypto.randomUUID()}.3`)));
    await uploadPart(a.owner, a.ralvon.id, part(1, 10, key)); // Still fine for the person who started it.
  });

  it("are cleared an hour after they were given up, and finished files never are", async () => {
    await clearUnfinished(new Date(Date.now() + 61 * 60_000)); // What other tests left.
    const before = await stored();
    const key = await uploadPart(a.owner, a.ralvon.id, part(0, 10));
    const id = await upload(a.owner, a.ralvon.id, file("done.txt", bytes(20)));
    await clearUnfinished(new Date(Date.now() + 50 * 60_000));
    expect(await used(a.owner, a.ralvon.id)).toBe(30);
    await clearUnfinished(new Date(Date.now() + 61 * 60_000));
    expect(await used(a.owner, a.ralvon.id)).toBe(20);
    expect(await stored()).toBe(before + 1);
    await hidden(uploadPart(a.owner, a.ralvon.id, part(1, 10, key)));
    await deleteDocument(a.owner, id);
  });
});

describe("the limit for all files together", () => {
  it("is 900 MB on Vercel's storage, none on a disk, and can be set", () => {
    vi.stubEnv("BLOB_READ_WRITE_TOKEN", ""); vi.stubEnv("BLOB_STORE_ID", "");
    expect(totalLimit()).toBeNull();
    vi.stubEnv("BLOB_READ_WRITE_TOKEN", "x");
    expect(totalLimit()).toBe(900 * MB);
    for (const [set, limit] of [["2048", 2048 * MB], ["0", null], ["nonsense", 900 * MB], ["-1", 900 * MB], [" ", 900 * MB]] as const) {
      vi.stubEnv("FILES_LIMIT_MB", set);
      expect(totalLimit()).toBe(limit);
    }
  });

  it("stops every client, counts archived ones, and tells clients nothing about the others", async () => {
    await fill(a.kite.id, 100 * MB);
    await archiveWorkspace(a.owner, a.kite.id);
    vi.stubEnv("FILES_LIMIT_MB", String((await everything() + 50) / MB));
    await refused(upload(a.ralvon.client, a.ralvon.id, file("a.txt", bytes(51))), /^There’s no room for it right now\. Ask Atul to make some\.$/);
    await refused(upload(a.owner, a.ralvon.id, file("a.txt", bytes(51))), /All clients’ files together/);
    await upload(a.ralvon.client, a.ralvon.id, file("a.txt", bytes(50)));
  });

  it("tells the owner when it is nearly full, and offers no size above it", async () => {
    await fill(a.ralvon.id, 10 * MB);
    vi.stubEnv("FILES_LIMIT_MB", String((await everything() + 5) / MB / 0.9));
    await upload(a.ralvon.client, a.ralvon.id, file("a.txt", bytes(10)));
    expect((await inbox(a.owner)).map((n) => n.title)).toContain("Storage for all clients is almost full");
    vi.stubEnv("FILES_LIMIT_MB", "900");
    expect((await storageOf(a.owner, a.ralvon.id)).choices).toEqual([100, 250, 500, 750]);
    await (await getDb()).update(workspaces).set({ storageLimitMb: 2048 }).where(eq(workspaces.id, a.ralvon.id));
    expect((await storageOf(a.owner, a.ralvon.id)).choices).toContain(2048); // What is set now is always there.
  });
});

it("writes sizes the way people do", () => {
  expect([0, 1023, 5 * 1024, 1.5 * MB, 3 * MB, 250 * MB, 1024 * MB, 2.5 * 1024 * MB, 10240 * MB].map(fileSize)).toEqual(["0 bytes", "1023 bytes", "5 KB", "1.5 MB", "3 MB", "250 MB", "1 GB", "2.5 GB", "10 GB"]);
});
