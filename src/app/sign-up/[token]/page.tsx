import type { Metadata } from "next";
import { finishSignUpAction } from "@/app/actions";
import { brandMetadata } from "@/components/brand-metadata";
import { ActionForm, PasswordField, Submit } from "@/components/forms";
import { LogoField } from "@/components/logo-field";
import { TimeZone } from "@/components/time-zone";
import { Field, field } from "@/components/ui";
import { Welcome } from "@/components/welcome";
import { MIN_PASSWORD } from "@/server/accounts";
import { readSignUp } from "@/server/sign-up";

export const metadata: Metadata = { ...brandMetadata(null, "Create your agency"), referrer: "no-referrer" };

export default async function FinishSignUp({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const found = await readSignUp(token);
  if (!found) {
    return (
      <Welcome title="This link no longer works" intro="Links work once, for 24 hours.">
        <p className="mb-3"><a href="/sign-up" className="font-medium text-action underline underline-offset-4">Get a new link</a></p>
        <a href="/sign-in" className="font-medium text-action underline underline-offset-4">Already have an account? Sign in</a>
      </Welcome>
    );
  }
  return (
    <Welcome title="Create your agency" intro="You’ll be its owner. Next, you can add clients and invite your team.">
      <ActionForm action={finishSignUpAction} className="space-y-5">
        <input type="hidden" name="token" value={token} />
        <TimeZone />
        <Field label="Email"><input type="email" value={found.email} readOnly autoComplete="username" className={`${field} bg-panel text-soft`} /></Field>
        <Field label="Agency name" hint="Your clients see it. You can change it later."><input name="agency" required maxLength={80} autoComplete="organization" className={field} /></Field>
        <LogoField label="Agency logo (optional)" hint="Your team and clients see your name and logo instead of Skylvo’s. You can add it later in Settings." />
        <Field label="Your name"><input name="name" required maxLength={80} autoComplete="name" className={field} /></Field>
        <PasswordField name="password" label="Choose a password" autoComplete="new-password" minLength={MIN_PASSWORD} hint={`At least ${MIN_PASSWORD} characters. Nobody else can see it.`} />
        <Submit className="w-full" busy="Creating">Create my agency</Submit>
      </ActionForm>
    </Welcome>
  );
}
