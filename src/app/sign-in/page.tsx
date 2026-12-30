import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { signInAction } from "@/app/actions";
import { ActionForm, PasswordField, Submit } from "@/components/forms";
import { Field, field } from "@/components/ui";
import { Welcome } from "@/components/welcome";
import { samePlace } from "@/lib/hosted";
import { mailReady } from "@/server/mail";
import { currentViewer } from "@/server/session";
import { canSignUp } from "@/server/sign-up";

export const metadata: Metadata = { title: "Sign in" };

export default async function SignIn({ searchParams }: { searchParams: Promise<{ to?: string | string[] }> }) {
  const { to } = await searchParams;
  const next = samePlace(typeof to === "string" ? to : undefined);
  if (await currentViewer()) redirect(next);
  const open = await canSignUp();
  return (
    <Welcome title="Sign in to 7DOT Teams" intro={open ? "Use the email you joined with." : "Use the email your invite was sent to."}>
      <ActionForm action={signInAction} className="space-y-5">
        <input type="hidden" name="to" value={next} />
        <Field label="Email"><input name="email" type="email" autoComplete="username" required className={field} /></Field>
        <PasswordField name="password" label="Password" autoComplete="current-password" hint={mailReady() ? undefined : "Forgot it? Ask the person who invited you for a new link."} />
        <Submit className="w-full">Sign in</Submit>
      </ActionForm>
      {mailReady() && <p className="mt-5"><Link href="/forgot" className="font-medium text-action underline underline-offset-4">Forgot your password?</Link></p>}
      {open && <p className="mt-8 border-t border-line pt-5 text-soft">Run an agency? <Link href="/sign-up" className="font-medium text-action underline underline-offset-4">Create your agency</Link></p>}
    </Welcome>
  );
}
