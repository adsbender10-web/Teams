import "server-only";
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lt, lte, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { getDb } from "@/db";
import { emails, members, notices, organisations, users, workspaces } from "@/db/schema";
import { brandName, hasName, PLATFORM, type Brand } from "@/lib/brand";
import { appUrl } from "@/lib/hosted";
import { count } from "@/lib/labels";
import { asText, needsHelp, summary, type TeamReport } from "@/lib/reports";
import { countTry, createReset, readInvite, type Viewer } from "./accounts";
import { ownerOnly } from "./access";
import { brandOf } from "./brand";
import { UserError } from "./errors";
import { canReach, deliver, MailError, mailReady, testInbox } from "./mail";
import { stillAllowed, stillThere } from "./notices";
import { createSignUp } from "./sign-up";
import { runsSite } from "./site";

const MINUTE = 60_000;
/** News waits a little, so several things become one email, and nothing is sent about what was read in the app meanwhile. */
const WAIT = 2 * MINUTE;
const GAP = 10 * MINUTE;
/** After a long stop, old news stays in the inbox but is no longer worth an email. */
const TOO_OLD = 12 * 60 * MINUTE;
const RETRY_AFTER = [1, 5, 30, 120, 360].map((m) => m * MINUTE);
const KEEP_FAILED = 7 * 24 * 60 * MINUTE;
const MOST_ITEMS = 12;
/** For an agency that signed up by itself. Otherwise a stranger could use this website’s mailbox to write to whole lists of people. */
const INVITES_A_DAY = 30;

type Role = Viewer["role"];
type Item = { title: string; detail: string | null; href: string; client?: string | null };

const safe = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const link = (path: string) => `${appUrl()}${path}`;
const homeOf = (role: Role) => role === "client" ? "/home" : "/inbox";
const settingsOf = (role: Role) => role === "client" ? "/home/settings" : "/settings";

/** The agency's logo and name, on dark green. */
function letterhead(brand: Brand | null): string {
  if (!brand?.logo) return safe(brandName(brand));
  const { src, width, height, light } = brand.logo;
  const named = hasName(brand.logo);
  const tall = Math.min(34, Math.round(200 * height / width));
  const picture = `<img src="${safe(link(src))}" alt="${named ? safe(brand.name) : ""}" width="${Math.round(tall * width / height)}" height="${tall}" style="display:inline-block;vertical-align:middle;border:0${light ? "" : ";background:#ffffff;border-radius:6px;padding:5px"}">`;
  return named ? picture : `${picture}<span style="vertical-align:middle;padding-left:12px">${safe(brand.name)}</span>`;
}

/** One plain layout for every email. Styles are inline because many mail apps ignore anything else. */
function layout(brand: Brand | null, body: string, footer: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head>
<body style="margin:0;background:#f4f7f5;font-family:'Segoe UI',Helvetica,Arial,sans-serif;font-size:16px;line-height:1.5;color:#10201b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #dfe6e2;border-radius:8px">
<tr><td style="background:#103a30;border-radius:8px 8px 0 0;padding:16px 28px;color:#ffffff;font-size:18px;font-weight:600">${letterhead(brand)}</td></tr>
<tr><td style="padding:28px">${body}</td></tr></table>
<p style="max-width:560px;margin:16px auto 0;font-size:13px;color:#5f716a">${footer}</p>
</td></tr></table></body></html>`;
}
const buttonTo = (href: string, label: string) => `<p style="margin:24px 0 0"><a href="${safe(href)}" style="display:inline-block;background:#14594a;color:#ffffff;text-decoration:none;font-weight:600;padding:11px 20px;border-radius:6px">${safe(label)}</a></p>`;
const heading = (words: string) => `<h1 style="margin:0 0 12px;font-size:21px;line-height:1.3">${safe(words)}</h1>`;

export function newsEmail(items: Item[], role: Role, brand: Brand | null) {
  const [first] = items;
  const shown = items.slice(0, MOST_ITEMS);
  const more = items.length - shown.length;
  const single = items.length === 1;
  const subject = single ? first!.title : `${first!.title}, and ${count(items.length - 1, "more update")}`;
  const settings = link(settingsOf(role));
  const about = (n: Item) => role !== "client" && n.client ? n.client : null; // Clients know which project is theirs.
  const small = (n: Item) => about(n) ? `<span style="font-size:14px;color:#5f716a">${safe(about(n)!)}</span>` : "";
  const body = single
    ? `${heading(first!.title)}${first!.detail ? `<p style="margin:0;color:#3f514a">${safe(first!.detail)}</p>` : ""}${small(first!)}${buttonTo(link(first!.href), `Open in ${brandName(brand)}`)}`
    : `${heading(`${items.length} updates`)}${shown.map((n) => `<p style="margin:0;padding:12px 0;border-top:1px solid #dfe6e2"><a href="${safe(link(n.href))}" style="color:#14594a;font-weight:600">${safe(n.title)}</a>${n.detail ? `<br><span style="color:#3f514a">${safe(n.detail)}</span>` : ""}${about(n) ? `<br>${small(n)}` : ""}</p>`).join("")}${more ? `<p style="margin:0;padding:12px 0;border-top:1px solid #dfe6e2">And ${more} more.</p>` : ""}${buttonTo(link(homeOf(role)), `Open ${brandName(brand)}`)}`;
  return {
    subject,
    body: `${shown.map((n) => [n.title, n.detail, about(n), link(n.href)].filter(Boolean).join("\n")).join("\n\n")}${more ? `\n\nAnd ${more} more: ${link(homeOf(role))}` : ""}\n\n--\nChoose which emails you get: ${settings}\n`,
    html: layout(brand, body, `<a href="${safe(settings)}" style="color:#5f716a">Choose which emails you get</a>`),
  };
}

/** Everyone's day in one email, for the owner. */
export function reportEmail(report: TeamReport, brand: Brand | null) {
  const url = link(`/reports?day=${report.day}`);
  const settings = link(settingsOf("owner"));
  const part = (label: string, words: string | null, look = "color:#3f514a") => words ? `<p style="margin:6px 0 0;${look}"><strong>${label}:</strong> ${safe(words).replace(/\n/g, "<br>")}</p>` : "";
  const people = report.people.map((p) => {
    const done = p.work.done.slice(0, MOST_ITEMS);
    const more = p.work.done.length - done.length;
    return `<div style="padding:16px 0;border-top:1px solid #dfe6e2"><p style="margin:0"><strong>${safe(p.name)}</strong>${p.status ? ` <span style="font-size:14px;color:#5f716a">${safe(p.status)}</span>` : ""}</p>
${p.note ? `<p style="margin:6px 0 0;color:#3f514a">${safe(p.note).replace(/\n/g, "<br>")}</p>` : p.sentAt ? "" : `<p style="margin:6px 0 0;color:#5f716a">Didn’t write a report.</p>`}
${part("Stuck", p.stuck, "color:#b3261e")}${done.length ? `<p style="margin:6px 0 0;color:#3f514a"><strong>Finished:</strong></p><ul style="margin:2px 0 0;padding-left:20px;color:#3f514a">${done.map((t) => `<li>${safe(t.title)} <span style="font-size:14px;color:#5f716a">${safe(t.client)}</span></li>`).join("")}${more ? `<li>And ${more} more</li>` : ""}</ul>` : ""}
${part("In progress", p.work.doing.slice(0, MOST_ITEMS).map((t) => t.title).join(", ") || null)}${part("Next", p.next)}</div>`;
  }).join("");
  const stuck = needsHelp(report).length;
  return {
    subject: `Daily report, ${report.label}${stuck ? `: ${count(stuck, "person needs", "people need")} help` : ""}`,
    body: `${asText(report)}\n\n${url}\n\n--\nChoose which emails you get: ${settings}\n`,
    html: layout(brand, `${heading(report.label)}<p style="margin:0 0 16px;color:#3f514a">${safe(summary(report))}</p>${people}${report.away ? `<p style="margin:0;padding:12px 0;border-top:1px solid #dfe6e2;color:#5f716a">${safe(report.away)}</p>` : ""}${buttonTo(url, "Open the report")}`, `<a href="${safe(settings)}" style="color:#5f716a">Choose which emails you get</a>`),
  };
}

/** The agency someone belongs to, for emails that start from an address alone. */
async function brandFor(email: string): Promise<Brand | null> {
  const db = await getDb();
  const [user] = await db.select({ orgId: users.orgId }).from(users).where(eq(sql`lower(${users.email})`, email.trim().toLowerCase()));
  return user ? brandOf(user.orgId) : null;
}

/** Gathers unread news into one email per person. Each notice is used once, even with two servers running. */
export async function queueNews(now = new Date()): Promise<number> {
  if (!mailReady()) return 0;
  const db = await getDb();
  const pending = await db.select({
    id: notices.id, title: notices.title, detail: notices.detail, href: notices.href, createdAt: notices.createdAt, client: workspaces.name,
    user: { id: users.id, orgId: users.orgId, email: users.email, role: users.role, mailedAt: users.mailedAt },
  }).from(notices)
    .innerJoin(users, eq(users.id, notices.userId))
    .innerJoin(organisations, and(eq(organisations.id, users.orgId), isNull(organisations.pausedAt)))
    .leftJoin(workspaces, eq(workspaces.id, notices.workspaceId))
    .leftJoin(members, and(eq(members.workspaceId, notices.workspaceId), eq(members.userId, users.id)))
    .where(and(
      isNull(notices.emailedAt), isNull(notices.readAt), gt(notices.createdAt, new Date(now.getTime() - TOO_OLD)),
      isNull(users.disabledAt), isNotNull(users.passwordHash), stillThere, stillAllowed(),
      sql`case ${notices.section} when 'attendance' then ${users.mailAttendance} when 'reports' then ${users.mailReports} else ${users.mailWork} end`,
    )).orderBy(asc(notices.createdAt)).limit(1000);

  let queued = 0;
  for (const list of Map.groupBy(pending.filter((n) => canReach(n.user.email)), (n) => n.user.id).values()) {
    const { user, createdAt } = list[0]!;
    if (createdAt.getTime() > now.getTime() - WAIT || (user.mailedAt && user.mailedAt.getTime() > now.getTime() - GAP)) continue;
    const brand = await brandOf(user.orgId);
    await db.transaction(async (tx) => {
      const mine = await tx.update(notices).set({ emailedAt: now }).where(and(inArray(notices.id, list.map((n) => n.id)), isNull(notices.emailedAt), isNull(notices.readAt))).returning({ id: notices.id });
      const items = list.filter((n) => mine.some((m) => m.id === n.id)).reverse(); // Newest first.
      if (!items.length) return;
      await tx.insert(emails).values({ userId: user.id, ...newsEmail(items, user.role, brand), nextTryAt: now });
      await tx.update(users).set({ mailedAt: now }).where(eq(users.id, user.id));
      queued++;
    });
  }
  return queued;
}

/** Sends what is waiting. Each try is counted before it starts, so a crash can't make it repeat without end. */
export async function sendQueued(now = new Date()): Promise<number> {
  if (!mailReady()) return 0;
  const db = await getDb();
  await db.delete(emails).where(lt(emails.gaveUpAt, new Date(now.getTime() - KEEP_FAILED)));
  const waiting = await db.transaction(async (tx) => {
    const due = await tx.select({ email: emails, to: users.email, disabledAt: sql<Date | null>`coalesce(${users.disabledAt}, ${organisations.pausedAt})` }).from(emails)
      .innerJoin(users, eq(users.id, emails.userId)).innerJoin(organisations, eq(organisations.id, users.orgId))
      .where(and(isNull(emails.gaveUpAt), lte(emails.nextTryAt, now))).orderBy(asc(emails.nextTryAt)).limit(20).for("update", { of: emails, skipLocked: true });
    for (const { email } of due) {
      await tx.update(emails).set({ tries: email.tries + 1, nextTryAt: new Date(now.getTime() + (RETRY_AFTER[email.tries] ?? RETRY_AFTER.at(-1)!)) }).where(eq(emails.id, email.id));
    }
    return due;
  });
  let sent = 0;
  for (const { email, to, disabledAt } of waiting) {
    try {
      if (!disabledAt) {
        await deliver({ id: email.id, to, subject: email.subject, text: email.body, html: email.html });
        sent++;
      }
      await db.delete(emails).where(eq(emails.id, email.id));
    } catch (error) {
      if (!(error instanceof MailError)) throw error;
      await db.update(emails).set({ problem: error.message, gaveUpAt: email.tries >= RETRY_AFTER.length ? now : null }).where(eq(emails.id, email.id));
    }
  }
  return sent;
}

/** Emails someone their link straight away. The link is secret, so it is never stored. The owner still gets it to copy. */
export async function emailInvite(viewer: Viewer, token: string, url: string): Promise<{ emailed?: string; notEmailed?: string }> {
  ownerOnly(viewer);
  const invite = await readInvite(token);
  if (!invite || invite.orgId !== viewer.orgId || !mailReady() || !canReach(invite.email)) return {};
  if (!(await runsSite(viewer))) {
    try { await countTry(await getDb(), `invites:${viewer.orgId}`, INVITES_A_DAY, 24 * 60 * MINUTE); }
    catch (error) {
      if (error instanceof UserError) return { notEmailed: `Your agency has sent ${INVITES_A_DAY} invites in a day, the most it can.` };
      throw error;
    }
  }
  const brand = await brandOf(invite.orgId);
  const [subject, intro, label] = invite.returning
    ? [`Choose a new password for ${brandName(brand)}`, "Use this link to choose a new password. If you didn’t expect it, you can ignore this email.", "Choose a password"]
    : invite.lead
      ? [`${viewer.name} sent you a quotation`, `It’s from ${invite.orgName}. Choose a password to read it, then accept or decline it there.`, "Read the quotation"]
    : invite.role === "client"
      ? [`${viewer.name} invited you to your ${invite.orgName} workspace`, "Send files, say what you need and see how your project is going, all in one place.", "Open my workspace"]
      : [`${viewer.name} invited you to ${invite.orgName}`, "Choose a password to open your account.", "Open my account"];
  const footer = "The link works once, for seven days. Don’t forward it, because whoever opens it can choose the password.";
  try {
    await deliver({
      id: randomUUID(), to: invite.email, subject, replyTo: canReach(viewer.email) ? viewer.email : undefined,
      text: `${subject}\n\n${intro}\n\n${url}\n\n${footer}\n`, html: layout(brand, `${heading(subject)}<p style="margin:0;color:#3f514a">${safe(intro)}</p>${buttonTo(url, label)}`, footer),
    });
    return { emailed: invite.email };
  } catch (error) {
    if (!(error instanceof MailError)) throw error;
    return { notEmailed: error.message };
  }
}

/** Emails a link to choose a new password, if the address belongs to someone. Never says which, not even to the person asking. */
export async function emailReset(email: string, urlFor: (token: string) => string): Promise<void> {
  if (!mailReady() || !canReach(email.trim())) return;
  const reset = await createReset(email);
  if (!reset) return;
  const url = urlFor(reset.token);
  const intro = "Someone asked for a new password for your account. If it was you, use this link to choose one.";
  const footer = "The link works once, for one hour. If you didn’t ask for it, ignore this email. Your password stays the same.";
  const brand = await brandFor(reset.email);
  const subject = `Choose a new password for ${brandName(brand)}`;
  try {
    await deliver({ id: randomUUID(), to: reset.email, subject, text: `${subject}\n\n${intro}\n\n${url}\n\n${footer}\n`, html: layout(brand, `${heading("Choose a new password")}<p style="margin:0;color:#3f514a">${safe(intro)}</p>${buttonTo(url, "Choose a new password")}`, footer) });
  } catch (error) {
    if (!(error instanceof MailError)) throw error;
    console.error("A new password link wasn’t emailed:", error.message);
  }
}

/**
 * Emails a link to make an agency. An address that has an account already hears that instead, so only its own reader learns it.
 * Nothing typed on the page is in it, so nobody can use this to send their own words to strangers.
 */
export async function emailSignUp(email: string, urlFor: (token: string) => string): Promise<void> {
  if (!mailReady() || !canReach(email)) return;
  const token = await createSignUp(email);
  const [subject, intro, url, label, footer] = token
    ? [`Create your agency on ${PLATFORM}`, "Use this link to name your agency and choose a password.", urlFor(token), "Create my agency", "The link works once, for 24 hours. If you didn’t ask for it, ignore this email. Nothing is created until it’s opened and filled in."]
    : [`You already have a ${PLATFORM} account`, "Someone, probably you, asked to create an agency with this address, but it already has an account. Sign in with it, or choose a new password if you forgot yours. If someone invited you, use the link they sent. To run an agency of your own as well, sign up with a different address.", link("/sign-in"), "Sign in", "If you didn’t ask for this, ignore this email. Nothing has changed."];
  try {
    await deliver({ id: randomUUID(), to: email, subject, text: `${subject}\n\n${intro}\n\n${url}\n\n${footer}\n`, html: layout(null, `${heading(subject)}<p style="margin:0;color:#3f514a">${safe(intro)}</p>${buttonTo(url, label)}`, footer) });
  } catch (error) {
    if (!(error instanceof MailError)) throw error;
    console.error("A sign-up link wasn’t emailed:", error.message);
  }
}

/** Tells someone their password was changed, in case it wasn't them. */
export async function emailPasswordChanged(to: string): Promise<void> {
  if (!mailReady() || !canReach(to)) return;
  const brand = await brandFor(to);
  const subject = `Your ${brandName(brand)} password was changed`;
  const intro = "If it was you, there’s nothing to do. If it wasn’t, choose a new one now. That signs everyone else out.";
  try {
    await deliver({ id: randomUUID(), to, subject, text: `${subject}\n\n${intro}\n\n${link("/forgot")}\n`, html: layout(brand, `${heading("Your password was changed")}<p style="margin:0;color:#3f514a">${safe(intro)}</p>${buttonTo(link("/forgot"), "It wasn’t me")}`, "This is always sent when a password changes.") });
  } catch (error) {
    if (!(error instanceof MailError)) throw error;
    console.error("The news about a changed password wasn’t emailed:", error.message);
  }
}

export async function mailSettings(viewer: Viewer) {
  const db = await getDb();
  const [me] = await db.select({ work: users.mailWork, attendance: users.mailAttendance, reports: users.mailReports }).from(users).where(eq(users.id, viewer.id));
  const problems = viewer.role !== "owner" ? [] : await db.select({ id: emails.id, name: users.name, problem: emails.problem, gaveUpAt: emails.gaveUpAt })
    .from(emails).innerJoin(users, eq(users.id, emails.userId)).where(and(eq(users.orgId, viewer.orgId), isNotNull(emails.problem))).orderBy(desc(emails.createdAt)).limit(10);
  return { ...me!, email: viewer.email, ready: mailReady(), testInbox: viewer.role === "owner" ? testInbox() : undefined, problems };
}

export type MailKind = "work" | "attendance" | "reports";
export async function setMail(viewer: Viewer, kind: MailKind, on: boolean): Promise<void> {
  const db = await getDb();
  await db.update(users).set(kind === "attendance" ? { mailAttendance: on } : kind === "reports" ? { mailReports: on } : { mailWork: on }).where(eq(users.id, viewer.id));
}

export async function sendTest(viewer: Viewer): Promise<void> {
  ownerOnly(viewer);
  const brand = await brandOf(viewer.orgId);
  const words = "Email works. Your team and clients will get their news like this.";
  try {
    await deliver({ id: randomUUID(), to: viewer.email, subject: `A test from ${brandName(brand)}`, text: `${words}\n`, html: layout(brand, `${heading("Email works")}<p style="margin:0;color:#3f514a">Your team and clients will get their news like this.</p>${buttonTo(link("/inbox"), `Open ${brandName(brand)}`)}`, "You asked for this test.") });
  } catch (error) {
    if (error instanceof MailError) throw new UserError(error.message);
    throw error;
  }
}
