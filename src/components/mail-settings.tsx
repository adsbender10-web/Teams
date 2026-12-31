import type { mailSettings } from "@/server/emails";
import { MailSwitch, TestEmail } from "./controls";

type Props = { settings: Awaited<ReturnType<typeof mailSettings>>; role: "owner" | "member" | "client"; owner: string };

export function MailSettings({ settings, role, owner }: Props) {
  const { ready, email, problems, testInbox } = settings;
  const kinds = role === "client"
    ? [{ kind: "work" as const, title: "Project news", about: `When the status changes, a file or comment is added, a call is planned, or ${owner} needs something from you.` }]
    : [
      { kind: "work" as const, title: "Client work", about: "Tasks, files, comments, requirements and the vault." },
      { kind: "attendance" as const, title: "Shifts and attendance", about: role === "owner" ? "Who worked a full or half day each time a shift ends, who is late, and who asks for leave." : "Your shift, your hours when it ends, answers to your requests, and how the team did." },
      { kind: "reports" as const, title: "Daily report", about: role === "owner" ? "What everyone did, once a day." : "A reminder to write yours." },
    ];
  return (
    <>
      <p className="mt-1.5 text-soft">{ready ? <>Sent to <span className="break-all">{email}</span>, a few minutes after something happens.{role !== "client" && " Anything you’ve already read here isn’t emailed."}</> : "Emails aren’t being sent yet. Your choices are saved for when they are."}</p>
      <ul className="mt-6 border-t border-line">
        {kinds.map(({ kind, title, about }) => (
          <li key={kind} className="flex items-center justify-between gap-6 border-b border-line py-4">
            <div><p className="font-semibold">{title}</p><p className="text-soft">{about}</p></div>
            <MailSwitch kind={kind} on={settings[kind]} label={`Email me about: ${title}`} />
          </li>
        ))}
      </ul>
      {role === "owner" && (
        <section className="mt-9">
          <h2 className="mb-2 text-base">{ready ? "Is email working?" : "Turn on email"}</h2>
          {testInbox && <p className="mb-3 text-soft">For testing, every email to anyone goes to <span className="break-all">{testInbox}</span> instead.</p>}
          {ready ? <TestEmail to={testInbox ?? email} /> : <p className="text-soft">Add the mail settings to the <code>.env</code> file and restart the app. The README explains it under “Email”. Until then, invites are links you copy and send.</p>}
          {problems.length > 0 && (
            <>
              <h3 className="mt-6">Emails that didn’t go out</h3>
              <ul>{problems.map((p) => <li key={p.id} className="border-b border-line py-2.5"><span className="font-medium">{p.name}</span><span className="block break-words text-soft">{p.problem} {p.gaveUpAt ? "Not trying again." : "Trying again soon."}</span></li>)}</ul>
            </>
          )}
        </section>
      )}
    </>
  );
}
