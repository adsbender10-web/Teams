import type { Metadata } from "next";
import { acceptInviteAction } from "@/app/actions";
import { ActionForm, PasswordField, Submit } from "@/components/forms";
import { Field, field } from "@/components/ui";
import { Welcome } from "@/components/welcome";
import { MIN_PASSWORD, readInvite } from "@/server/accounts";
import { mailReady } from "@/server/mail";

export const metadata: Metadata = { title: "Accept your invite", referrer: "no-referrer" };

export default async function Invite({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const invite = await readInvite(token);
  if (!invite) {
    return (
      <Welcome title="This link no longer works" intro={`Links work once, and only for a while. ${mailReady() ? "Get a new one by email, or ask the person who invited you." : "Ask the person who sent it for a new one."}`}>
        {mailReady() && <p className="mb-3"><a href="/forgot" className="font-medium text-action underline underline-offset-4">Email me a new link</a></p>}
        <a href="/sign-in" className="font-medium text-action underline underline-offset-4">Already have a password? Sign in</a>
      </Welcome>
    );
  }
  const title = invite.returning ? "Choose a new password" : invite.lead ? `${invite.orgName} sent you a quotation` : invite.role === "client" ? `${invite.orgName} invited you to your workspace` : `Welcome to ${invite.orgName}`;
  const intro = invite.returning ? "This replaces your old password and signs you out on other devices."
    : invite.lead ? "Choose a password to read it, then accept or decline it there."
    : invite.role === "client" ? "Send files, say what you need and see how the project is going, all in one place."
    : "Choose a password to open your account.";
  return (
    <Welcome title={title} intro={intro}>
      <ActionForm action={acceptInviteAction} className="space-y-5">
        <input type="hidden" name="token" value={token} />
        <Field label="Email"><input type="email" value={invite.email} readOnly autoComplete="username" className={`${field} bg-panel text-soft`} /></Field>
        <PasswordField name="password" label="Choose a password" autoComplete="new-password" minLength={MIN_PASSWORD} hint={`At least ${MIN_PASSWORD} characters. Nobody else can see it.`} />
        <Submit className="w-full">{invite.returning ? "Save and sign in" : invite.lead ? "Read the quotation" : invite.role === "client" ? "Open my workspace" : "Open my account"}</Submit>
      </ActionForm>
    </Welcome>
  );
}
