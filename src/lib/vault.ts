/**
 * The vault's locks. All of this runs in the browser; the server only ever receives the sealed results.
 *
 *  - Each person has a pair of keys. The private one is sealed with their vault password (and, for the owner, a recovery key).
 *  - Each workspace has one key that seals its items. That key is sealed separately to every person let in.
 *
 * It uses only the browser's own Web Crypto: PBKDF2, HKDF, RSA-OAEP and AES-GCM.
 * Every sealed value names what it belongs to, so one can't be passed off as another.
 */
type Bytes = Uint8Array<ArrayBuffer>;
export type SealedKeys = { publicKey: string; salt: string; iterations: number; privateKey: string; recovery: string | null };
export type ItemLabel = { name: string; kind: "login" | "key" | "text" };
export type ItemSecret = { value: string; username?: string; url?: string };

export const MIN_VAULT_PASSWORD = 12;
export const ITERATIONS = 600_000;
const RSA = { name: "RSA-OAEP", hash: "SHA-256" } as const;
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // No I, L, O or U, which are easy to misread.

/** The password, recovery key or data didn't match. Nothing more is known, and nothing more should be said. */
export class WrongKey extends Error {}
/** The password was right, but the public key stored beside the private one isn't its other half. Someone changed it. */
export class ChangedKeys extends Error {}

const GUESSED_FIRST = /p[a@4][s$5]{2}w[o0]rd|qwerty(uiop)?|asdfgh|zxcvbn|letmein|welcome|admin|secret|vault|7dot|skylvo|teams?|(19|20)\d\d|0?123456789?0?|987654321|12345|abcdef/g;
/** The password is all that protects a stolen copy of the database, so what every guessing program tries first won't do. */
export function tooEasy(password: string): boolean {
  const rest = password.normalize("NFKC").toLowerCase().replace(GUESSED_FIRST, "");
  return new Set(rest).size < 6;
}

const encode = (text: string): Bytes => new TextEncoder().encode(text);
const random = (length: number): Bytes => crypto.getRandomValues(new Uint8Array(length));

function toText(data: ArrayBuffer | Bytes): string {
  let out = "";
  for (const byte of new Uint8Array(data)) out += String.fromCharCode(byte);
  return btoa(out);
}
const toBytes = (text: string): Bytes => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

async function seal(key: CryptoKey, data: Bytes, belongsTo: string): Promise<string> {
  const iv = random(12);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: encode(belongsTo) }, key, data));
  const all = new Uint8Array(iv.length + sealed.length);
  all.set(iv);
  all.set(sealed, iv.length);
  return toText(all);
}

async function unseal(key: CryptoKey, sealed: string, belongsTo: string): Promise<Bytes> {
  try {
    const all = toBytes(sealed);
    return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: all.slice(0, 12), additionalData: encode(belongsTo) }, key, all.slice(12)));
  } catch {
    throw new WrongKey();
  }
}

/** Slow on purpose, so a stolen database can't be tried against millions of passwords quickly. */
async function keyFromPassword(password: string, salt: string, iterations: number): Promise<CryptoKey> {
  if (iterations < ITERATIONS) throw new WrongKey(); // Never accept a weaker setting than we would have saved.
  const base = await crypto.subtle.importKey("raw", encode(password.normalize("NFKC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: toBytes(salt), iterations }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

/** Reads a recovery key however it was typed: spaces, dashes, small letters, O for 0. */
function readRecoveryKey(typed: string): Bytes {
  const text = typed.toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  if (text.length !== 32 || [...text].some((c) => !ALPHABET.includes(c))) throw new WrongKey();
  const bits = [...text].map((c) => ALPHABET.indexOf(c).toString(2).padStart(5, "0")).join("");
  return Uint8Array.from({ length: 20 }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8), 2));
}

/** 160 random bits, so unlike a password it needs no slowing down. */
export function newRecoveryKey(): string {
  const bits = [...random(20)].map((b) => b.toString(2).padStart(8, "0")).join("");
  return bits.match(/.{5}/g)!.map((five) => ALPHABET[parseInt(five, 2)]).join("").match(/.{4}/g)!.join("-");
}

async function keyFromRecovery(typed: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", readRecoveryKey(typed), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: encode("7dot vault recovery") }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

const passwordSeal = (userId: string) => `private key, password, ${userId}`;
const recoverySeal = (userId: string) => `private key, recovery, ${userId}`;
/** Can't be copied out of the browser once it's in use. */
const privateKeyFrom = (data: Bytes) => crypto.subtle.importKey("pkcs8", data, RSA, false, ["decrypt"]);

async function sealWithPassword(userId: string, data: Bytes, password: string) {
  const salt = toText(random(16));
  return { salt, iterations: ITERATIONS, privateKey: await seal(await keyFromPassword(password, salt, ITERATIONS), data, passwordSeal(userId)) };
}

export async function makeKeys(userId: string, password: string, recoveryKey?: string): Promise<{ keys: SealedKeys; privateKey: CryptoKey }> {
  const pair = await crypto.subtle.generateKey({ ...RSA, modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]) }, true, ["encrypt", "decrypt"]);
  const data = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  const keys: SealedKeys = {
    publicKey: toText(await crypto.subtle.exportKey("spki", pair.publicKey)),
    ...(await sealWithPassword(userId, data, password)),
    recovery: recoveryKey ? await seal(await keyFromRecovery(recoveryKey), data, recoverySeal(userId)) : null,
  };
  return { keys, privateKey: await privateKeyFrom(data) };
}

/** Works out the public half again, so a swapped one can't end up in someone's security code or get a vault sealed for a stranger. */
async function mustMatch(data: Bytes, publicKey: string): Promise<Bytes> {
  const { kty, n, e } = await crypto.subtle.exportKey("jwk", await crypto.subtle.importKey("pkcs8", data, RSA, true, ["decrypt"]));
  const half = await crypto.subtle.importKey("jwk", { kty, n, e }, RSA, true, ["encrypt"]);
  if (toText(await crypto.subtle.exportKey("spki", half)) !== publicKey) throw new ChangedKeys();
  return data;
}

type Proof = { password: string } | { recoveryKey: string };
const readPrivateKey = async (userId: string, keys: SealedKeys, proof: Proof) => mustMatch(await unsealPrivateKey(userId, keys, proof), keys.publicKey);
async function unsealPrivateKey(userId: string, keys: SealedKeys, proof: Proof): Promise<Bytes> {
  if ("password" in proof) return unseal(await keyFromPassword(proof.password, keys.salt, keys.iterations), keys.privateKey, passwordSeal(userId));
  if (!keys.recovery) throw new WrongKey();
  return unseal(await keyFromRecovery(proof.recoveryKey), keys.recovery, recoverySeal(userId));
}

export const unlock = async (userId: string, keys: SealedKeys, proof: Proof) => privateKeyFrom(await readPrivateKey(userId, keys, proof));

/** Same private key, new password. Everyone's access and the recovery key stay as they were. */
export async function changePassword(userId: string, keys: SealedKeys, proof: Proof, password: string): Promise<SealedKeys> {
  return { ...keys, ...(await sealWithPassword(userId, await readPrivateKey(userId, keys, proof), password)) };
}

/** A new recovery key. The old one stops working. */
export async function changeRecoveryKey(userId: string, keys: SealedKeys, proof: Proof, recoveryKey: string): Promise<SealedKeys> {
  return { ...keys, recovery: await seal(await keyFromRecovery(recoveryKey), await readPrivateKey(userId, keys, proof), recoverySeal(userId)) };
}

/** A code for a public key, to compare over a call: proof that a key really is that person's. Long enough that nobody can search for a key with the same one. */
export async function safetyCode(publicKey: string): Promise<string> {
  const hash = new DataView(await crypto.subtle.digest("SHA-256", toBytes(publicKey)));
  return [0, 4, 8, 12, 16, 20].map((at) => String(hash.getUint32(at) % 10_000).padStart(4, "0")).join(" ");
}

export const newWorkspaceKey = () => crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);

/** Locks a workspace's key so only the owner of that public key can use it. */
export async function shareKey(workspaceKey: CryptoKey, publicKey: string, workspaceId: string): Promise<string> {
  const to = await crypto.subtle.importKey("spki", toBytes(publicKey), RSA, false, ["encrypt"]);
  return toText(await crypto.subtle.encrypt({ ...RSA, label: encode(`workspace key, ${workspaceId}`) }, to, await crypto.subtle.exportKey("raw", workspaceKey)));
}

export async function receiveKey(privateKey: CryptoKey, sealed: string, workspaceId: string, toShare = false): Promise<CryptoKey> {
  try {
    const raw = await crypto.subtle.decrypt({ ...RSA, label: encode(`workspace key, ${workspaceId}`) }, privateKey, toBytes(sealed));
    return await crypto.subtle.importKey("raw", raw, "AES-GCM", toShare, ["encrypt", "decrypt"]);
  } catch {
    throw new WrongKey();
  }
}

type Parts = { label: ItemLabel; secret: ItemSecret };
const itemSeal = (workspaceId: string, itemId: string, part: keyof Parts) => `item ${part}, ${workspaceId}, ${itemId}`;

export async function sealItem<P extends keyof Parts>(key: CryptoKey, workspaceId: string, itemId: string, part: P, value: Parts[P]): Promise<string> {
  const data = encode(JSON.stringify(value));
  // Rounded up with spaces, so the size doesn't hint at how long a password is.
  const padded = new Uint8Array(Math.ceil(data.length / 256) * 256).fill(32);
  padded.set(data);
  return seal(key, padded, itemSeal(workspaceId, itemId, part));
}

export async function openItem<P extends keyof Parts>(key: CryptoKey, workspaceId: string, itemId: string, part: P, sealed: string): Promise<Parts[P]> {
  return JSON.parse(new TextDecoder().decode(await unseal(key, sealed, itemSeal(workspaceId, itemId, part)))) as Parts[P];
}
