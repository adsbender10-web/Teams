import { deflateSync } from "node:zlib";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { GET as logoRoute } from "@/app/logo/[id]/route";
import { getDb } from "@/db";
import { logos, organisations } from "@/db/schema";
import { hasName, tabIcon } from "@/lib/brand";
import { viewerForToken } from "@/server/accounts";
import { copyDatabase } from "@/server/backup";
import { brandOf, readLogo, removeLogo, saveLogo } from "@/server/brand";
import { emailInvite, emailReset, emailSignUp, newsEmail } from "@/server/emails";
import { NotFoundError, UserError } from "@/server/errors";
import { deliver } from "@/server/mail";
import { inviteMember } from "@/server/people";
import { createSignUp, finishSignUp } from "@/server/sign-up";
import { agency, PASSWORD } from "./setup";

vi.mock("@/server/mail", async (original) => ({ ...await original<typeof import("@/server/mail")>(), canReach: () => true, mailReady: () => true, deliver: vi.fn(async () => {}) }));
const sent = vi.mocked(deliver);

/** A picture with the right size written in it, which is all the server reads. */
function picture(width: number, height: number, extra = 0): string {
  const size = Buffer.alloc(8);
  size.writeUInt32BE(width, 0); size.writeUInt32BE(height, 4);
  return `data:image/png;base64,${Buffer.concat([Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"), size, Buffer.from([8, 6, 0, 0, 0]), deflateSync(Buffer.alloc(9)), Buffer.alloc(extra)]).toString("base64")}`;
}

let a: Awaited<ReturnType<typeof agency>>;
let b: Awaited<ReturnType<typeof agency>>;
beforeAll(async () => {
  [a, b] = [await agency("Bright"), await agency("Other")];
  await (await getDb()).update(organisations).set({ runsSite: true, signUpsOpen: true }).where(eq(organisations.id, b.owner.orgId));
});

describe("an agency's logo", () => {
  it("shows for that agency only, and its address changes with it", async () => {
    expect(await brandOf(a.owner.orgId)).toEqual({ name: a.owner.orgName, logo: null });
    await saveLogo(a.owner, { logo: picture(400, 100), logoLight: "" });
    const first = (await brandOf(a.owner.orgId))!.logo!;
    expect(first).toMatchObject({ width: 400, height: 100, light: false });
    await new Promise((done) => setTimeout(done, 5));
    await saveLogo(a.owner, { logo: picture(100, 100), logoLight: "yes" });
    const second = (await brandOf(a.owner.orgId))!.logo!;
    expect(second).toMatchObject({ width: 100, height: 100, light: true });
    expect(second.src).not.toBe(first.src);
    expect((await brandOf(b.owner.orgId))!.logo).toBeNull();
  });

  it("is changed by the owner and nobody else", async () => {
    for (const who of [a.ekansh, a.ralvon.client]) {
      await expect(saveLogo(who, { logo: picture(10, 10) })).rejects.toBeInstanceOf(NotFoundError);
      await expect(removeLogo(who)).rejects.toBeInstanceOf(NotFoundError);
    }
    expect((await brandOf(a.owner.orgId))!.logo).not.toBeNull();
  });

  it("is only ever a small PNG", async () => {
    const svg = `data:image/svg+xml;base64,${Buffer.from("<svg onload='alert(1)'/>").toString("base64")}`;
    const page = `data:image/png;base64,${Buffer.from("<script>alert(1)</script>".repeat(4)).toString("base64")}`;
    for (const logo of ["", "hello", svg, page, picture(5000, 10), picture(0, 10), picture(10, 10, 300 * 1024)]) await expect(saveLogo(a.owner, { logo })).rejects.toBeInstanceOf(UserError);
  });

  it("can be opened without signing in, and only as a picture", async () => {
    const { src } = (await brandOf(a.owner.orgId))!.logo!;
    const ask = (path: string) => logoRoute(new Request(`http://localhost${path}`), { params: Promise.resolve({ id: path.split("/")[2]!.split("?")[0]! }) });
    const now = await ask(src);
    expect([now.status, now.headers.get("content-type"), now.headers.get("x-content-type-options")]).toEqual([200, "image/png", "nosniff"]);
    expect(now.headers.get("cache-control")).toContain("immutable");
    expect((await ask(`/logo/${a.owner.orgId}?v=1`)).headers.get("cache-control")).not.toContain("immutable");
    expect((await ask(`/logo/${b.owner.orgId}`)).status).toBe(404);
    expect((await ask("/logo/nonsense")).status).toBe(404);
  });

  it("is in the daily backup", async () => {
    const { gunzipSync } = await import("node:zlib");
    expect(gunzipSync(await copyDatabase()).toString()).toContain((await readLogo(a.owner.orgId))!.png.toString("base64"));
  });

  it("can be taken off again", async () => {
    await removeLogo(a.owner);
    expect(await brandOf(a.owner.orgId)).toEqual({ name: a.owner.orgName, logo: null });
    expect(await readLogo(a.owner.orgId)).toBeNull();
  });
});

describe("signing up", () => {
  const details = { agency: "Studio", name: "Priya", password: PASSWORD, timezone: "Asia/Kolkata" };
  it("takes a logo along, or none", async () => {
    const make = async (more: object) => (await viewerForToken(await finishSignUp((await createSignUp(`new${Math.random()}@else.example`))!, { ...details, ...more })))!;
    expect(await brandOf((await make({ logo: picture(300, 100), logoLight: "yes" })).orgId)).toMatchObject({ name: "Studio", logo: { width: 300, light: true } });
    expect(await brandOf((await make({})).orgId)).toEqual({ name: "Studio", logo: null });
  });
  it("keeps the link working when the logo is refused", async () => {
    const token = (await createSignUp("again@else.example"))!;
    await expect(finishSignUp(token, { ...details, logo: "nonsense" })).rejects.toBeInstanceOf(UserError);
    expect(await finishSignUp(token, details)).toBeTruthy();
  });
});

describe("whose name people see", () => {
  it("a paused or unknown agency has none", async () => {
    const db = await getDb();
    await db.update(organisations).set({ pausedAt: new Date() }).where(eq(organisations.id, a.owner.orgId));
    expect(await brandOf(a.owner.orgId)).toBeNull();
    await db.update(organisations).set({ pausedAt: null }).where(eq(organisations.id, a.owner.orgId));
    expect([await brandOf("other"), await brandOf(crypto.randomUUID())]).toEqual([null, null]);
  });

  it("emails carry the agency's, and never Skylvo's, once someone belongs to one", async () => {
    await saveLogo(a.owner, { logo: picture(100, 100) });
    const token = await inviteMember(a.owner, { name: "Noor", email: "noor@else.example", jobTitle: "" });
    sent.mockClear();
    await emailInvite(a.owner, token, "https://x.example/invite/1");
    await emailReset(a.ekansh.email, (t) => `https://x.example/invite/${t}`);
    const news = newsEmail([{ title: "One", detail: null, href: "/" }], "member", await brandOf(a.owner.orgId));
    for (const mail of [...sent.mock.calls.map(([m]) => m), news]) {
      expect(mail.html).toContain(a.owner.orgName);
      expect(mail.html).toContain(`/logo/${a.owner.orgId}?v=`);
      expect(JSON.stringify(mail)).not.toMatch(/Skylvo|7DOT/);
    }
    expect(sent).toHaveBeenCalledTimes(2);
    await emailSignUp("someone@else.example", (t) => `https://x.example/sign-up/${t}`);
    expect(sent.mock.lastCall![0].subject).toBe("Create your agency on Skylvo");
  });

  it("an agency's name can't slip anything into the page or an email", () => {
    const brand = { name: `<b>"&`, logo: null };
    expect(newsEmail([{ title: "x", detail: null, href: "/" }], "member", brand).html).not.toContain("<b>");
    expect(decodeURIComponent(tabIcon({ name: "< &", logo: null }).url)).toContain(">&#60;&#38;</text>");
  });

  it("only a wide logo stands without the name next to it", () => {
    const logo = (width: number, height: number) => ({ src: "/", width, height, light: false });
    expect([hasName(logo(400, 100)), hasName(logo(100, 100)), hasName(null)]).toEqual([true, false, false]);
  });
});
