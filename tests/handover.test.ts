import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { getDb } from "@/db";
import { handovers, members, shifts, users, vaultAccess, vaultKeys } from "@/db/schema";
import { makeKeys, newRecoveryKey, newWorkspaceKey, openItem, receiveKey, sealItem, shareKey, unlock } from "@/lib/vault";
import { viewerForToken, signIn, type Viewer } from "@/server/accounts";
import { history } from "@/server/activity";
import { clockIn, setShift } from "@/server/attendance";
import { NotFoundError, UserError } from "@/server/errors";
import { acceptOwnership, cancelHandover, finishHandover, handoverForMember, handoverForOwner, offerOwnership } from "@/server/handover";
import { freshNews, inbox } from "@/server/notices";
import { hashPassword } from "@/server/passwords";
import { inviteMember, setRemoved, setSwitch } from "@/server/people";
import { assignable, createTask, updateTask } from "@/server/tasks";
import { addItem, letIn, openSecret, setUpVault, startAgain, startVault, vaultPage } from "@/server/vault";
import { archiveWorkspace, listWorkspaces } from "@/server/workspaces";
import { agency, PASSWORD } from "./setup";

const hidden = (p: Promise<unknown>) => expect(p).rejects.toBeInstanceOf(NotFoundError);
const refused = (p: Promise<unknown>) => expect(p).rejects.toBeInstanceOf(UserError);
const VAULT_PASSWORD = "only my browser knows";
const recovery = newRecoveryKey();

let a: Awaited<ReturnType<typeof agency>>;
const again = async (who: Viewer) => (await viewerForToken(await signIn(who.email, PASSWORD)))!;
const owners = async () => (await (await getDb()).select({ id: users.id }).from(users).where(and(eq(users.orgId, a.owner.orgId), eq(users.role, "owner")))).map((u) => u.id);

beforeEach(async () => {
  a = await agency();
  await (await getDb()).update(users).set({ passwordHash: await hashPassword(PASSWORD) }).where(eq(users.id, a.owner.id));
});

/** Sets up two vaults with something in each, one of a client that is archived since. Ekansh has been let into the first. */
async function withVaults() {
  const [owner, ekansh] = await Promise.all([makeKeys(a.owner.id, VAULT_PASSWORD, recovery), makeKeys(a.ekansh.id, VAULT_PASSWORD)]);
  await setUpVault(a.owner, owner.keys);
  const items: { ws: string; id: string }[] = [];
  for (const ws of [a.ralvon.id, a.kite.id]) {
    const key = await newWorkspaceKey();
    await startVault(a.owner, ws, [{ userId: a.owner.id, publicKey: owner.keys.publicKey, sealedKey: await shareKey(key, owner.keys.publicKey, ws) }]);
    const id = crypto.randomUUID();
    await addItem(a.owner, ws, { id, label: await sealItem(key, ws, id, "label", { name: "Key", kind: "key" }), secret: await sealItem(key, ws, id, "secret", { value: `secret of ${ws}` }) });
    items.push({ ws, id });
    if (ws !== a.ralvon.id) continue;
    await setUpVault(a.ekansh, ekansh.keys);
    await setSwitch(a.owner, ws, a.ekansh.id, "vault", true);
    await letIn(a.owner, ws, { userId: a.ekansh.id, publicKey: ekansh.keys.publicKey, sealedKey: await shareKey(key, ekansh.keys.publicKey, ws) });
  }
  await archiveWorkspace(a.owner, a.kite.id);
  return { owner, ekansh, items };
}
/** What the owner's browser does in the last step. */
async function sealAll() {
  const { keys, vaults, offer } = await handoverForOwner(a.owner);
  const mine = await unlock(a.owner.id, keys!, { password: VAULT_PASSWORD });
  return Promise.all(vaults.map(async (v) => ({ workspaceId: v.id, userId: offer!.id, publicKey: offer!.publicKey!, sealedKey: await shareKey(await receiveKey(mine, v.sealedKey!, v.id, true), offer!.publicKey!, v.id) })));
}

describe("without a vault", () => {
  it("swaps the two, and only then", async () => {
    await offerOwnership(a.owner, a.ekansh.id);
    expect((await freshNews(a.ekansh))[0]).toMatchObject({ title: `Atul wants to make you the owner of ${a.owner.orgName}`, href: "/ownership" });
    await refused(finishHandover(a.owner, PASSWORD, [])); // Not accepted yet.
    await acceptOwnership(a.ekansh, {});
    expect((await inbox(a.owner))[0]).toMatchObject({ title: "Ekansh is ready to be the owner" });
    await refused(finishHandover(a.owner, "a wrong password", []));
    expect(await owners()).toEqual([a.owner.id]);

    await finishHandover(a.owner, PASSWORD, []);
    expect(await owners()).toEqual([a.ekansh.id]);
    const [atul, ekansh] = [await again(a.owner), await again(a.ekansh)];
    expect([atul.role, ekansh.role]).toEqual(["member", "owner"]);
    expect((await listWorkspaces(ekansh)).map((w) => w.name).sort()).toEqual(["kite", "ralvon"]);
    expect((await listWorkspaces(atul)).map((w) => w.can)).toEqual(Array(2).fill({ tasks: true, documents: true, details: true, vault: false }));
    expect((await inbox(ekansh))[0]!.title).toBe(`You’re now the owner of ${a.owner.orgName}`);
    expect((await inbox(atul)).some((n) => n.title.includes("ready to be the owner"))).toBe(false);

    // The old owner's powers are gone, and the new one can use theirs on them.
    await hidden(setSwitch(atul, a.ralvon.id, a.ashutosh.id, "details", true));
    await hidden(inviteMember(atul, { name: "X", email: `x-${a.kite.id}@test.example` }));
    await hidden(finishHandover(atul, PASSWORD, []));
    await setSwitch(ekansh, a.ralvon.id, atul.id, "details", false);
    expect((await history(ekansh, a.kite.id)).items[0]).toMatchObject({ kind: "owner.changed", subject: "Ekansh", actor: "Atul" });
    await setRemoved(ekansh, atul.id, true);
  });

  it("keeps tasks with the people they were given to", async () => {
    const id = await createTask(a.owner, a.ralvon.id, { title: "Shared", assignees: [a.owner.id, a.ekansh.id] });
    await offerOwnership(a.owner, a.ekansh.id);
    await acceptOwnership(a.ekansh, {});
    await finishHandover(a.owner, PASSWORD, []);
    const ekansh = await again(a.ekansh);
    expect((await assignable(ekansh, a.ralvon.id)).map((p) => p.name).sort()).toEqual(["Ashutosh", "Atul", "Ekansh"]);
    await updateTask(ekansh, id, { title: "Still shared", assignees: [a.owner.id, a.ekansh.id] });
  });

  it("ends the new owner's shift", async () => {
    await setShift(a.owner, a.ekansh.id, { startsAt: "00:00", endsAt: "23:59", days: [1, 2, 3, 4, 5, 6, 7], fullHours: 8 });
    await clockIn(a.ekansh).catch(() => {}); // In the last minute of a day there is no shift to start.
    await offerOwnership(a.owner, a.ekansh.id);
    await acceptOwnership(a.ekansh, {});
    await finishHandover(a.owner, PASSWORD, []);
    const db = await getDb();
    expect(await db.select().from(shifts).where(eq(shifts.userId, a.ekansh.id))).toEqual([]);
    expect(await db.select().from(members).where(eq(members.userId, a.ekansh.id))).toEqual([]);
  });
});

describe("who may do what", () => {
  it("only the owner offers, only to someone who has joined their own team", async () => {
    const other = await agency("Other");
    const token = await inviteMember(a.owner, { name: "New", email: `new-${a.kite.id}@test.example` });
    const [waiting] = await (await getDb()).select().from(users).where(eq(users.email, `new-${a.kite.id}@test.example`));
    expect(token).toBeTruthy();
    await hidden(offerOwnership(a.ekansh, a.ashutosh.id));
    await hidden(offerOwnership(a.ralvon.client, a.ekansh.id));
    for (const id of [a.owner.id, a.ralvon.client.id, waiting!.id, other.ekansh.id]) await hidden(offerOwnership(a.owner, id));
    await hidden(handoverForOwner(a.ekansh));
    expect((await handoverForOwner(a.owner)).people.map((p) => p.name)).toEqual(["Ashutosh", "Ekansh"]);
  });

  it("only the person who was asked can accept or say no", async () => {
    await offerOwnership(a.owner, a.ekansh.id);
    expect(await handoverForMember(a.ashutosh)).toBeNull();
    await hidden(acceptOwnership(a.ashutosh, {}));
    await hidden(cancelHandover(a.ashutosh));
    await hidden(cancelHandover(a.ralvon.client));
    await hidden(handoverForMember(a.ralvon.client));
    expect(await handoverForMember(a.ekansh)).toMatchObject({ owner: "Atul", ready: false });
    await cancelHandover(a.ekansh);
    expect((await inbox(a.owner))[0]!.title).toBe("Ekansh doesn’t want to be the owner");
    await hidden(acceptOwnership(a.ekansh, {}));
  });

  it("stops when it is taken back, given to someone else, or the person is removed", async () => {
    await offerOwnership(a.owner, a.ekansh.id);
    await acceptOwnership(a.ekansh, {});
    await offerOwnership(a.owner, a.ashutosh.id); // Someone else has to accept for themselves.
    await refused(finishHandover(a.owner, PASSWORD, []));
    expect(await handoverForMember(a.ekansh)).toBeNull();
    expect((await inbox(a.ekansh)).some((n) => n.title.includes("make you the owner"))).toBe(false);

    await acceptOwnership(a.ashutosh, {});
    await cancelHandover(a.owner);
    await refused(finishHandover(a.owner, PASSWORD, []));

    await offerOwnership(a.owner, a.ashutosh.id);
    await acceptOwnership(a.ashutosh, {});
    await setRemoved(a.owner, a.ashutosh.id, true);
    await setRemoved(a.owner, a.ashutosh.id, false);
    await refused(finishHandover(a.owner, PASSWORD, []));
    expect(await owners()).toEqual([a.owner.id]);
  });

  it("happens once, even when confirmed twice at the same moment", async () => {
    await offerOwnership(a.owner, a.ekansh.id);
    await acceptOwnership(a.ekansh, {});
    const tries = await Promise.allSettled([finishHandover(a.owner, PASSWORD, []), finishHandover(a.owner, PASSWORD, [])]);
    expect(tries.filter((t) => t.status === "fulfilled")).toHaveLength(1);
    expect(await owners()).toEqual([a.ekansh.id]);
  });

  it("slows down someone guessing the password", async () => {
    await offerOwnership(a.owner, a.ekansh.id);
    await acceptOwnership(a.ekansh, {});
    for (let i = 0; i < 8; i++) await refused(finishHandover(a.owner, `guess ${i}`, []));
    await expect(finishHandover(a.owner, PASSWORD, [])).rejects.toThrow(/Too many tries/);
  });

  it("can never leave two owners", async () => {
    await expect((await getDb()).update(users).set({ role: "owner" }).where(eq(users.id, a.ekansh.id))).rejects.toThrow();
  });
});

describe("with vaults in use", () => {
  it("passes on every vault, to someone who never used one", async () => {
    const { items } = await withVaults();
    await openSecret(a.owner, a.ralvon.id, items[0]!.id);
    await offerOwnership(a.owner, a.ashutosh.id);
    expect(await handoverForMember(a.ashutosh)).toMatchObject({ withVault: true, keys: null });
    await hidden(acceptOwnership(a.ashutosh, {})); // An owner without a way in would lock everyone out.
    await hidden(acceptOwnership(a.ashutosh, { keys: (await makeKeys(a.ashutosh.id, VAULT_PASSWORD)).keys })); // Nor without a recovery key.
    const mine = newRecoveryKey();
    const made = await makeKeys(a.ashutosh.id, "another long password", mine);
    await acceptOwnership(a.ashutosh, { keys: made.keys });

    const shares = await sealAll();
    expect(shares).toHaveLength(2); // The archived client's too.
    await refused(finishHandover(a.owner, PASSWORD, shares.slice(1)));
    await refused(finishHandover(a.owner, PASSWORD, [shares[0], shares[0]]));
    await refused(finishHandover(a.owner, PASSWORD, shares.map((s) => ({ ...s, userId: a.ekansh.id }))));
    await refused(finishHandover(a.owner, PASSWORD, [])); 
    expect(await owners()).toEqual([a.owner.id]);
    await finishHandover(a.owner, PASSWORD, shares);

    const [atul, ashutosh] = [await again(a.owner), await again(a.ashutosh)];
    const seen = await vaultPage(ashutosh, a.ralvon.id);
    // With the recovery key alone, as if they had already forgotten the password.
    const theirKey = await receiveKey(await unlock(ashutosh.id, seen.keys!, { recoveryKey: mine }), seen.sealedKey!, a.ralvon.id);
    expect(await openItem(theirKey, a.ralvon.id, items[0]!.id, "secret", await openSecret(ashutosh, a.ralvon.id, items[0]!.id))).toEqual({ value: `secret of ${a.ralvon.id}` });
    const db = await getDb();
    const [archived] = await db.select().from(vaultAccess).where(and(eq(vaultAccess.workspaceId, a.kite.id), eq(vaultAccess.userId, ashutosh.id)));
    await receiveKey(made.privateKey, archived!.sealedKey, a.kite.id);

    // The old owner is out, and what they opened is marked. Others who were let in stay.
    await hidden(vaultPage(atul, a.ralvon.id));
    await hidden(openSecret(atul, a.ralvon.id, items[0]!.id));
    expect(await db.select().from(vaultAccess).where(eq(vaultAccess.userId, atul.id))).toEqual([]);
    expect((await db.select().from(vaultKeys).where(eq(vaultKeys.userId, atul.id)))[0]!.recovery).toBeNull();
    expect(seen.exposed).toEqual([{ itemId: items[0]!.id, name: "Atul" }]);
    await openSecret(a.ekansh, a.ralvon.id, items[0]!.id);

    // And they can be let back in like anyone else.
    await setSwitch(ashutosh, a.ralvon.id, atul.id, "vault", true);
    expect((await vaultPage(atul, a.ralvon.id)).sealedKey).toBeNull();
  });

  it("works for someone who already uses the vault, and stops if they change their keys in between", async () => {
    const { ekansh, items } = await withVaults();
    await offerOwnership(a.owner, a.ekansh.id);
    await hidden(acceptOwnership(a.ekansh, {}));
    await refused(acceptOwnership(a.ekansh, { keys: (await makeKeys(a.ekansh.id, VAULT_PASSWORD, recovery)).keys })); // Would replace the keys they have.
    const { changeRecoveryKey } = await import("@/lib/vault");
    const sealed = await changeRecoveryKey(a.ekansh.id, ekansh.keys, { password: VAULT_PASSWORD }, recovery);
    await acceptOwnership(a.ekansh, { recovery: sealed.recovery });
    const old = await sealAll();

    await startAgain(a.ekansh);
    expect((await handoverForOwner(a.owner)).offer).toMatchObject({ ready: false });
    await refused(finishHandover(a.owner, PASSWORD, old));
    const next = await makeKeys(a.ekansh.id, "yet another password", recovery);
    await acceptOwnership(a.ekansh, { keys: next.keys });
    await refused(finishHandover(a.owner, PASSWORD, old)); // Sealed for keys that are gone.
    await finishHandover(a.owner, PASSWORD, await sealAll());

    const me = await again(a.ekansh);
    const seen = await vaultPage(me, a.ralvon.id);
    const key = await receiveKey(next.privateKey, seen.sealedKey!, a.ralvon.id);
    expect(await openItem(key, a.ralvon.id, items[0]!.id, "secret", await openSecret(me, a.ralvon.id, items[0]!.id))).toEqual({ value: `secret of ${a.ralvon.id}` });
  });

  it("stops if a vault was started after the page was opened", async () => {
    const owner = await makeKeys(a.owner.id, VAULT_PASSWORD, recovery);
    await setUpVault(a.owner, owner.keys);
    await offerOwnership(a.owner, a.ekansh.id);
    await acceptOwnership(a.ekansh, { keys: (await makeKeys(a.ekansh.id, VAULT_PASSWORD, recovery)).keys });
    const key = await newWorkspaceKey();
    await startVault(a.owner, a.ralvon.id, [{ userId: a.owner.id, publicKey: owner.keys.publicKey, sealedKey: await shareKey(key, owner.keys.publicKey, a.ralvon.id) }]);
    await refused(finishHandover(a.owner, PASSWORD, []));
    await finishHandover(a.owner, PASSWORD, await sealAll());
    expect(await owners()).toEqual([a.ekansh.id]);
    expect(await (await getDb()).select().from(handovers).where(eq(handovers.orgId, a.owner.orgId))).toEqual([]);
  });
});
