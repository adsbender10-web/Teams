import { sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { getDb } from "@/db";
import { makeKeys, newRecoveryKey, newWorkspaceKey, openItem, receiveKey, sealItem, shareKey, WrongKey } from "@/lib/vault";
import type { Viewer } from "@/server/accounts";
import { history } from "@/server/activity";
import { NotFoundError, UserError } from "@/server/errors";
import { inbox } from "@/server/notices";
import { addMember, removeMember, setRemoved, setSwitch } from "@/server/people";
import { addItem, deleteItem, letIn, openSecret, saveRecovery, saveVaultPassword, setUpVault, startAgain, startVault, updateItem, vaultPage } from "@/server/vault";
import { agency } from "./setup";

const PASSWORD = "only my browser knows";
const SECRET = "sk_live_never_on_the_server";
const hidden = (p: Promise<unknown>) => expect(p).rejects.toBeInstanceOf(NotFoundError);
const refused = (p: Promise<unknown>) => expect(p).rejects.toBeInstanceOf(UserError);

type Made = Awaited<ReturnType<typeof makeKeys>>;
let a: Awaited<ReturnType<typeof agency>>;
let ws: string;
let keys: Record<"owner" | "client" | "ekansh", Made>;
let key: CryptoKey;
const recovery = newRecoveryKey();

const share = async (who: Viewer, made: Made, to = ws) => ({ userId: who.id, publicKey: made.keys.publicKey, sealedKey: await shareKey(key, made.keys.publicKey, to) });
async function save(who: Viewer, name = "Payment gateway, live key", value = SECRET) {
  const id = crypto.randomUUID();
  await addItem(who, ws, { id, label: await sealItem(key, ws, id, "label", { name, kind: "key" }), secret: await sealItem(key, ws, id, "secret", { value }) });
  return id;
}

beforeAll(async () => {
  a = await agency();
  ws = a.ralvon.id;
  key = await newWorkspaceKey();
  const [owner, client, ekansh] = await Promise.all([makeKeys(a.owner.id, PASSWORD, recovery), makeKeys(a.ralvon.client.id, PASSWORD), makeKeys(a.ekansh.id, PASSWORD)]);
  keys = { owner, client, ekansh };
});

// These run in order, the way a real vault is set up.
describe("the vault", () => {
  let item: string;

  it("is started by the owner, with a recovery key", async () => {
    await hidden(setUpVault(a.ralvon.client, keys.client.keys));
    await hidden(setUpVault(a.owner, { ...keys.owner.keys, recovery: null }));
    await refused(setUpVault(a.owner, { ...keys.owner.keys, iterations: 1000 }));
    await setUpVault(a.owner, keys.owner.keys);
    await refused(setUpVault(a.owner, keys.owner.keys));
    await setUpVault(a.ralvon.client, keys.client.keys);
  });

  it("always gives the owner a key, and starts only once", async () => {
    await hidden(startVault(a.ekansh, ws, [await share(a.owner, keys.owner)]));
    await hidden(startVault(a.kite.client, ws, [await share(a.owner, keys.owner)]));
    await hidden(startVault(a.ralvon.client, ws, [await share(a.ralvon.client, keys.client)]));
    await refused(startVault(a.ralvon.client, ws, [await share(a.owner, keys.ekansh), await share(a.ralvon.client, keys.client)]));
    const both = [await share(a.owner, keys.owner), await share(a.ralvon.client, keys.client)];
    const tries = await Promise.allSettled([startVault(a.ralvon.client, ws, both), startVault(a.owner, ws, both)]);
    expect(tries.filter((t) => t.status === "fulfilled")).toHaveLength(1);
  });

  it("lets the owner open what the client saved, and records it", async () => {
    item = await save(a.ralvon.client);
    const seen = await vaultPage(a.owner, ws);
    expect(JSON.stringify(seen.items)).not.toContain("secret");
    const theirKey = await receiveKey(keys.owner.privateKey, seen.sealedKey!, ws);
    expect((await openItem(theirKey, ws, item, "label", seen.items[0]!.label)).name).toBe("Payment gateway, live key");
    expect(seen.log).toHaveLength(0);
    expect(await openItem(theirKey, ws, item, "secret", await openSecret(a.owner, ws, item))).toEqual({ value: SECRET });
    expect((await vaultPage(a.owner, ws)).log).toMatchObject([{ who: "Atul", itemId: item }]);
    expect((await inbox(a.owner)).some((n) => n.title === "ralvon added something to the vault")).toBe(true);
  });

  it("stays shut for a developer until it is switched on and the owner shares the key", async () => {
    await hidden(vaultPage(a.ekansh, ws));
    await hidden(openSecret(a.ekansh, ws, item));
    await setUpVault(a.ekansh, keys.ekansh.keys);
    await refused(letIn(a.owner, ws, await share(a.ekansh, keys.ekansh))); // Not switched on.

    await setSwitch(a.owner, ws, a.ekansh.id, "vault", true);
    expect(await vaultPage(a.ekansh, ws)).toMatchObject({ sealedKey: null, items: [], people: [], log: [] });
    await hidden(openSecret(a.ekansh, ws, item));
    await hidden(save(a.ekansh));

    await hidden(letIn(a.ekansh, ws, await share(a.ekansh, keys.ekansh)));
    await hidden(letIn(a.ralvon.client, ws, await share(a.ekansh, keys.ekansh)));
    await refused(letIn(a.owner, ws, await share(a.ashutosh, keys.ekansh)));
    await letIn(a.owner, ws, await share(a.ekansh, keys.ekansh));
    const seen = await vaultPage(a.ekansh, ws);
    await openItem(await receiveKey(keys.ekansh.privateKey, seen.sealedKey!, ws), ws, item, "secret", await openSecret(a.ekansh, ws, item));
    expect(seen).toMatchObject({ people: [], log: [], exposed: [] });
    expect((await inbox(a.ekansh)).some((n) => n.title.startsWith("You can open"))).toBe(true);
  });

  it("keeps the agency's own items, people and log from the client", async () => {
    const internal = await save(a.ekansh, "Server settings");
    const seen = await vaultPage(a.ralvon.client, ws);
    expect(seen.items.map((i) => i.id)).toEqual([item]);
    expect(JSON.stringify(seen)).not.toMatch(/Ekansh/);
    await hidden(openSecret(a.ralvon.client, ws, internal));
    await hidden(vaultPage(a.kite.client, ws));
    await hidden(openSecret(a.kite.client, ws, item));
    await hidden(openSecret(a.owner, a.kite.id, item));
  });

  it("lets people change only their own items, and the owner any", async () => {
    const label = await sealItem(key, ws, item, "label", { name: "x", kind: "key" });
    await hidden(updateItem(a.ekansh, ws, item, label));
    await hidden(deleteItem(a.ekansh, ws, item));
    await updateItem(a.ralvon.client, ws, item, label);
    await updateItem(a.owner, ws, item, label);
  });

  it("shuts at once when switched off, and says which secrets to change", async () => {
    expect((await vaultPage(a.owner, ws)).exposed).toEqual([]);
    await setSwitch(a.owner, ws, a.ekansh.id, "vault", false);
    await hidden(openSecret(a.ekansh, ws, item));
    const marked = async () => (await vaultPage(a.owner, ws)).exposed.some((e) => e.itemId === item && e.name === "Ekansh");
    expect(await marked()).toBe(true);

    // Switching it back on isn't enough. The owner has to share the key again.
    await setSwitch(a.owner, ws, a.ekansh.id, "vault", true);
    await hidden(openSecret(a.ekansh, ws, item));
    await letIn(a.owner, ws, await share(a.ekansh, keys.ekansh));
    await removeMember(a.owner, ws, a.ekansh.id);
    await addMember(a.owner, ws, a.ekansh.id);
    await hidden(openSecret(a.ekansh, ws, item));

    const label = await sealItem(key, ws, item, "label", { name: "x", kind: "key" });
    await updateItem(a.owner, ws, item, label);
    expect(await marked()).toBe(true);
    await updateItem(a.owner, ws, item, label, await sealItem(key, ws, item, "secret", { value: "changed" }));
    expect(await marked()).toBe(false);
  });

  it("also marks what someone saved or changed themselves, because they know it without opening it", async () => {
    // Ekansh saved "Server settings" and is without access now.
    const theirs = (await vaultPage(a.owner, ws)).items.find((i) => i.byId === a.ekansh.id)!.id;
    expect((await vaultPage(a.owner, ws)).exposed).toEqual([{ itemId: theirs, name: "Ekansh" }]);
    const label = await sealItem(key, ws, theirs, "label", { name: "Server settings", kind: "key" });
    const secret = await sealItem(key, ws, theirs, "secret", { value: "new" });
    await (await getDb()).execute(sql`update vault_items set changed_by = null`); // As on items from before this was written down.
    expect((await vaultPage(a.owner, ws)).exposed).toEqual([{ itemId: theirs, name: "Ekansh" }]);
    await updateItem(a.owner, ws, theirs, label, secret);
    expect((await vaultPage(a.owner, ws)).exposed).toEqual([]);

    await setSwitch(a.owner, ws, a.ekansh.id, "vault", true);
    await letIn(a.owner, ws, await share(a.ekansh, keys.ekansh));
    await updateItem(a.ekansh, ws, theirs, label, secret);
    await setSwitch(a.owner, ws, a.ekansh.id, "vault", false);
    expect((await vaultPage(a.owner, ws)).exposed).toEqual([{ itemId: theirs, name: "Ekansh" }]);
    await updateItem(a.owner, ws, theirs, label, secret);
  });

  it("stays shut for someone removed from the team and brought back", async () => {
    await setSwitch(a.owner, ws, a.ekansh.id, "vault", true);
    await letIn(a.owner, ws, await share(a.ekansh, keys.ekansh));
    await setRemoved(a.owner, a.ekansh.id, true);
    await refused(letIn(a.owner, ws, await share(a.ekansh, keys.ekansh)));
    await setRemoved(a.owner, a.ekansh.id, false);
    await hidden(vaultPage(a.ekansh, ws));
  });

  it("can be started again by a client who forgot their password, but not by the owner", async () => {
    await hidden(startAgain(a.owner));
    await startAgain(a.ralvon.client);
    await hidden(openSecret(a.ralvon.client, ws, item));
    const next = await makeKeys(a.ralvon.client.id, "a different password");
    await setUpVault(a.ralvon.client, next.keys);
    expect((await inbox(a.owner))[0]!.title).toMatch(/waiting to be let into their vault/);
    await refused(letIn(a.owner, ws, await share(a.ralvon.client, keys.client))); // Sealed for the old keys.
    await letIn(a.owner, ws, await share(a.ralvon.client, next));
    await openSecret(a.ralvon.client, ws, item);
  });

  it("changes the password or recovery key without touching the rest", async () => {
    const { salt, iterations, privateKey } = keys.ekansh.keys;
    await saveVaultPassword(a.owner, { salt, iterations, privateKey, publicKey: "ignored", recovery: "ignored" });
    expect((await vaultPage(a.owner, ws)).keys).toMatchObject({ publicKey: keys.owner.keys.publicKey, recovery: keys.owner.keys.recovery, salt });
    await hidden(saveRecovery(a.ekansh, privateKey));
  });

  it("tells people when their vault password or recovery key was replaced", async () => {
    const told = async (who: Viewer) => (await inbox(who)).map((n) => n.title);
    expect(await told(a.owner)).toContain("Your vault password was changed");
    await saveRecovery(a.owner, keys.owner.keys.recovery);
    expect(await told(a.owner)).toContain("Your vault’s recovery key was replaced");
    expect(await told(a.ralvon.client)).toContain("Your vault password was removed, to start again");
  });

  it("wipes a deleted secret but keeps its place in the log", async () => {
    await deleteItem(a.ralvon.client, ws, item);
    await hidden(openSecret(a.owner, ws, item));
    // A change that was already on its way can't bring it back.
    const second = await save(a.owner, "Old key");
    const label = await sealItem(key, ws, second, "label", { name: "x", kind: "key" });
    await Promise.allSettled([deleteItem(a.owner, ws, second), updateItem(a.owner, ws, second, label, await sealItem(key, ws, second, "secret", { value: "x" }))]);
    const { rows } = await (await getDb()).execute(sql`select 1 from vault_items where deleted_at is not null and secret is not null`) as unknown as { rows: unknown[] };
    expect(rows).toEqual([]);
    const seen = await vaultPage(a.owner, ws);
    expect(seen.items.some((i) => i.id === item)).toBe(false);
    expect(seen.log.some((l) => l.itemId === item)).toBe(true);
  });

  it("never holds anything readable in the database", async () => {
    await save(a.owner, "Hosting account");
    const db = await getDb();
    const { rows } = await db.execute(sql`select (select json_agg(i) from vault_items i)::text || (select json_agg(k) from vault_keys k)::text || (select json_agg(x) from vault_access x)::text as everything`) as unknown as { rows: { everything: string }[] };
    const text = rows[0]!.everything;
    expect(text.length).toBeGreaterThan(5000);
    for (const secret of [SECRET, "Hosting account", "Server settings", PASSWORD, recovery]) {
      expect(text).not.toContain(secret);
      expect(text).not.toContain(btoa(secret));
    }
    await expect(receiveKey(keys.ekansh.privateKey, (await vaultPage(a.owner, ws)).sealedKey!, ws)).rejects.toBeInstanceOf(WrongKey);
  });
});

it("the activity history says the vault changed, and never what is in it", async () => {
  const { items } = await history(a.owner, ws, { section: "vault" });
  expect(items.map((i) => i.kind)).toEqual(expect.arrayContaining(["vault.started", "vault.added", "vault.changed", "vault.deleted"]));
  expect(items.every((i) => i.subject === null && i.detail === null && i.href === null)).toBe(true);
});
