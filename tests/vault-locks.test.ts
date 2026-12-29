import { beforeAll, describe, expect, it } from "vitest";
import {
  ChangedKeys, changePassword, changeRecoveryKey, makeKeys, newRecoveryKey, newWorkspaceKey, openItem, receiveKey, safetyCode, sealItem, shareKey, tooEasy, unlock, WrongKey,
} from "@/lib/vault";

const PASSWORD = "correct horse battery";
const wrong = (p: Promise<unknown>) => expect(p).rejects.toBeInstanceOf(WrongKey);
const recovery = newRecoveryKey();
let atul: Awaited<ReturnType<typeof makeKeys>>;
let ekansh: Awaited<ReturnType<typeof makeKeys>>;

beforeAll(async () => { [atul, ekansh] = await Promise.all([makeKeys("atul", PASSWORD, recovery), makeKeys("ekansh", "another long password")]); });

/** Changes one character in the middle, as someone tampering with the database might. */
const tamper = (text: string) => { const i = text.length >> 1; return text.slice(0, i) + (text[i] === "A" ? "B" : "A") + text.slice(i + 1); };

describe("vault password", () => {
  it("unlocks only with the right password, for the right person", async () => {
    await unlock("atul", atul.keys, { password: PASSWORD });
    await wrong(unlock("atul", atul.keys, { password: PASSWORD + " " }));
    await wrong(unlock("ekansh", atul.keys, { password: PASSWORD }));
    await wrong(unlock("atul", { ...atul.keys, privateKey: tamper(atul.keys.privateKey) }, { password: PASSWORD }));
  });
  it("refuses a setting made weaker behind our back", () => wrong(unlock("atul", { ...atul.keys, iterations: 1000 }, { password: PASSWORD })));
  it("notices when someone put another public key in its place", async () => {
    const swapped = { ...atul.keys, publicKey: ekansh.keys.publicKey };
    for (const proof of [{ password: PASSWORD }, { recoveryKey: recovery }]) await expect(unlock("atul", swapped, proof)).rejects.toBeInstanceOf(ChangedKeys);
    await expect(changePassword("atul", swapped, { password: PASSWORD }, "a brand new password")).rejects.toBeInstanceOf(ChangedKeys);
  });
  it("can't be one that is guessed first", () => {
    for (const easy of ["password1234", "Password@2026", "123456789012", "qwerty123456", "aaaaaaaaaaaa", "abababababab", "welcome12345", "7dotteams2026", "P@ssw0rd!!!!"]) expect(tooEasy(easy), easy).toBe(true);
    for (const fine of [PASSWORD, "only my browser knows", "mango-river-42-tiles", "Xk9#vT2$qLm8", "मेरा गुप्त शब्द है"]) expect(tooEasy(fine), fine).toBe(false);
  });
  it("gives a private key that can't be copied out of the browser", async () => {
    const key = await unlock("atul", atul.keys, { password: PASSWORD });
    expect(key.extractable).toBe(false);
    await expect(crypto.subtle.exportKey("pkcs8", key)).rejects.toThrow();
  });
});

describe("recovery key", () => {
  it("is long, random and grouped for writing down", () => {
    expect(recovery).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(new Set(Array.from({ length: 200 }, newRecoveryKey)).size).toBe(200);
  });
  it("works however it is typed, and only when correct", async () => {
    await unlock("atul", atul.keys, { recoveryKey: recovery });
    await unlock("atul", atul.keys, { recoveryKey: ` ${recovery.toLowerCase().replaceAll("-", " ").replaceAll("0", "o").replaceAll("1", "l")} ` });
    await wrong(unlock("atul", atul.keys, { recoveryKey: newRecoveryKey() }));
    await wrong(unlock("atul", atul.keys, { recoveryKey: recovery.slice(0, -1) }));
    await wrong(unlock("ekansh", ekansh.keys, { recoveryKey: recovery }));
  });
  it("sets a new password without losing access to anything", async () => {
    const sealed = await shareKey(await newWorkspaceKey(), atul.keys.publicKey, "ralvon");
    const after = await changePassword("atul", atul.keys, { recoveryKey: recovery }, "a brand new password");
    await wrong(unlock("atul", after, { password: PASSWORD }));
    await receiveKey(await unlock("atul", after, { password: "a brand new password" }), sealed, "ralvon");
    await unlock("atul", after, { recoveryKey: recovery });
  });
  it("stops working once it's replaced", async () => {
    const next = newRecoveryKey();
    const after = await changeRecoveryKey("atul", atul.keys, { password: PASSWORD }, next);
    await unlock("atul", after, { recoveryKey: next });
    await wrong(unlock("atul", after, { recoveryKey: recovery }));
    await wrong(changeRecoveryKey("atul", atul.keys, { password: "not the password" }, next));
  });
});

describe("workspace key and items", () => {
  it("opens only for the people it was shared with, and only in that workspace", async () => {
    const key = await newWorkspaceKey();
    const forEkansh = await shareKey(key, ekansh.keys.publicKey, "ralvon");
    const item = await sealItem(key, "ralvon", "1", "secret", { value: "sk_live_पासवर्ड" });
    const theirs = await receiveKey(ekansh.privateKey, forEkansh, "ralvon");
    expect(await openItem(theirs, "ralvon", "1", "secret", item)).toEqual({ value: "sk_live_पासवर्ड" });
    expect(theirs.extractable).toBe(false);
    await wrong(receiveKey(atul.privateKey, forEkansh, "ralvon"));
    await wrong(receiveKey(ekansh.privateKey, forEkansh, "kite"));
  });
  it("notices changed, swapped or moved items", async () => {
    const [key, other] = [await newWorkspaceKey(), await newWorkspaceKey()];
    const secret = await sealItem(key, "ralvon", "1", "secret", { value: "x" });
    await wrong(openItem(key, "ralvon", "1", "secret", tamper(secret)));
    await wrong(openItem(key, "ralvon", "2", "secret", secret));
    await wrong(openItem(key, "kite", "1", "secret", secret));
    await wrong(openItem(key, "ralvon", "1", "label", secret));
    await wrong(openItem(other, "ralvon", "1", "secret", secret));
  });
  it("never seals the same thing the same way twice, or shows how long it is", async () => {
    const key = await newWorkspaceKey();
    const [a, b, long] = await Promise.all(["x", "x", "x".repeat(200)].map((value) => sealItem(key, "r", "1", "secret", { value })));
    expect(a).not.toBe(b);
    expect(a!.length).toBe(long!.length);
  });
  it("gives each public key its own steady code", async () => {
    const code = await safetyCode(atul.keys.publicKey);
    expect(code).toMatch(/^(\d{4} ){5}\d{4}$/);
    expect(await safetyCode(atul.keys.publicKey)).toBe(code);
    expect(await safetyCode(ekansh.keys.publicKey)).not.toBe(code);
  });
});
