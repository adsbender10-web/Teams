import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { forgotAction } from "@/app/actions";
import { ActionForm, Submit } from "@/components/forms";
import { Field, field } from "@/components/ui";
import { Welcome } from "@/components/welcome";
import { mailReady } from "@/server/mail";
import { currentBrand } from "@/server/session";

export const metadata: Metadata = { title: "Forgot your password?" };

const toSignIn = <p className="mt-5"><Link href="/sign-in" className="font-medium text-action underline underline-offset-4">Back to sign in</Link></p>;

export default async function Forgot({ searchParams }: { searchParams: Promise<{ sent?: string | string[] }> }) {
  await connection(); // Whether email is on is decided where the app runs, not where it was built.
  const brand = await currentBrand();
  if (!mailReady()) return <Welcome brand={brand} title="Forgot your password?" intro="Ask the person who invited you for a new link. You can use it to choose a new password.">{toSignIn}</Welcome>;
  if ((await searchParams).sent) {
    return (
      <Welcome brand={brand} title="Check your email" intro="If that address has an account, we’ve sent it a link to choose a new password. It works for one hour.">
        <p className="text-soft">Nothing after a few minutes? Look in your spam folder, <Link href="/forgot" className="font-medium text-action underline underline-offset-4">try again</Link>, or ask the person who invited you for a link.</p>
        {toSignIn}
      </Welcome>
    );
  }
  return (
    <Welcome brand={brand} title="Forgot your password?" intro="Enter the email you sign in with. We’ll send you a link to choose a new password.">
      <ActionForm action={forgotAction} className="space-y-5">
        <Field label="Email"><input name="email" type="email" autoComplete="username" required maxLength={254} className={field} /></Field>
        <Submit className="w-full" busy="Sending">Email me a link</Submit>
      </ActionForm>
      {toSignIn}
    </Welcome>
  );
}
