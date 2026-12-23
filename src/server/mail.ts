import "server-only";
import nodemailer from "nodemailer";

/**
 * Sends one email, through Resend (RESEND_API_KEY) or any mailbox (SMTP_HOST).
 * Resend uses ordinary web traffic, for hosts that block SMTP.
 */
export type Mail = { id: string; to: string; subject: string; text: string; html: string; replyTo?: string };

const env = (name: string) => process.env[name]?.trim() || undefined;
/** On someone's own computer, every email goes here instead of to the real person. */
export const testInbox = () => env("MAIL_TEST_TO");
const isLocal = (host: string) => ["localhost", "127.0.0.1", "::1"].includes(host);

export const mailReady = () => Boolean(env("MAIL_FROM") && (env("RESEND_API_KEY") || env("SMTP_HOST")));

/** Example addresses can't receive anything, and bounced emails make a mailbox look like a spammer. */
export const canReach = (address: string) => Boolean(testInbox()) || !/[@.](example|test|invalid|localhost)$|[@.]example\.(com|net|org)$/i.test(address);

/** A problem worth showing to the owner. */
export class MailError extends Error {}

export async function deliver(mail: Mail): Promise<void> {
  const from = env("MAIL_FROM");
  if (!from || !mailReady()) throw new MailError("Email isn’t set up.");
  if (!canReach(mail.to)) throw new MailError(`${mail.to} is only an example address.`);
  const oneLine = mail.subject.replace(/\s+/g, " ").trim().slice(0, 200);
  const inbox = testInbox();
  const [to, subject] = inbox ? [inbox, `[For ${mail.to}] ${oneLine}`] : [mail.to, oneLine];
  if (env("RESEND_API_KEY")) await viaResend({ ...mail, to, subject }, from);
  else await viaSmtp({ ...mail, to, subject }, from);
}

async function viaResend(mail: Mail, from: string): Promise<void> {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env("RESEND_API_KEY")}`, "Content-Type": "application/json", "Idempotency-Key": mail.id },
    body: JSON.stringify({ from, to: [mail.to], subject: mail.subject, text: mail.text, html: mail.html, reply_to: mail.replyTo, headers: { "Auto-Submitted": "auto-generated" } }),
    signal: AbortSignal.timeout(15_000),
  }).catch(() => { throw new MailError("Couldn’t reach Resend."); });
  if (response.ok) return;
  const { message } = (await response.json().catch(() => ({}))) as { message?: string };
  throw new MailError(`Resend said no: ${(message ?? `error ${response.status}`).slice(0, 200)}`);
}

async function viaSmtp(mail: Mail, from: string): Promise<void> {
  const host = env("SMTP_HOST")!;
  const port = Number(env("SMTP_PORT") ?? 465);
  const user = env("SMTP_USER");
  const transport = nodemailer.createTransport({
    host, port, secure: port === 465, requireTLS: port !== 465 && !isLocal(host), // Never sends the password or the email unprotected.
    auth: user ? { user, pass: env("SMTP_PASSWORD") ?? "" } : undefined,
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
  });
  const domain = /@([^\s>]+)/.exec(from)?.[1] ?? "localhost";
  try {
    await transport.sendMail({ from, to: mail.to, subject: mail.subject, text: mail.text, html: mail.html, replyTo: mail.replyTo, messageId: `<${mail.id}@${domain}>`, headers: { "Auto-Submitted": "auto-generated" } });
  } catch (error) {
    const { code, response, message } = error as { code?: string; response?: string; message?: string };
    throw new MailError(
      code === "EAUTH" ? "The mail server refused the username or password."
      : code === "ETIMEDOUT" || code === "ECONNECTION" || code === "ESOCKET" || code === "EDNS" ? `Couldn’t reach ${host} on port ${port}. Some hosts block email; Resend works there.`
      : `The mail server said no: ${(response ?? message ?? "unknown reason").slice(0, 200)}`);
  } finally {
    transport.close();
  }
}
