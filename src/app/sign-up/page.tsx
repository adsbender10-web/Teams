import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { signUpAction } from "@/app/actions";
import { brandMetadata } from "@/components/brand-metadata";
import { ActionForm, Submit } from "@/components/forms";
import { Field, field } from "@/components/ui";
import { Welcome } from "@/components/welcome";
import { canSignUp } from "@/server/sign-up";

/** Always Skylvo’s own page: whoever opens it wants an agency of their own. */
export const metadata: Metadata = brandMetadata(null, "Create your agency");

const toSignIn = <p className="mt-5"><Link href="/sign-in" className="font-medium text-action underline underline-offset-4">Already have an account? Sign in</Link></p>;

export default async function SignUp({ searchParams }: { searchParams: Promise<{ sent?: string | string[] }> }) {
  await connection();
  if (!(await canSignUp())) return <Welcome title="New agencies can’t join right now" intro="If someone invited you to theirs, use the link they sent you.">{toSignIn}</Welcome>;
  if ((await searchParams).sent) {
    return (
      <Welcome title="Check your email" intro="We’ve sent you a link to finish creating your agency. It works for 24 hours.">
        <p className="text-soft">Nothing after a few minutes? Look in your spam folder, or <Link href="/sign-up" className="font-medium text-action underline underline-offset-4">try again</Link>.</p>
        {toSignIn}
      </Welcome>
    );
  }
  return (
    <Welcome title="Create your agency" intro="Get a workspace for each client, and choose who on your team sees what. Start with your email, and we’ll send you a link.">
      <ActionForm action={signUpAction} className="space-y-5">
        <Field label="Your work email" hint="You’ll sign in with it."><input name="email" type="email" autoComplete="username" required maxLength={254} className={field} /></Field>
        <Submit className="w-full" busy="Sending">Email me a link</Submit>
      </ActionForm>
      <p className="mt-5 text-soft">Joining an agency as a client or team member? Ask them for an invite instead.</p>
      {toSignIn}
    </Welcome>
  );
}
