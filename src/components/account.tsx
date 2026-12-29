import { changeNameAction, changeOwnEmailAction, changePasswordAction, signOutOthersAction } from "@/app/actions";
import { dayIn, momentWithin } from "@/lib/dates";
import { MIN_PASSWORD, type Viewer } from "@/server/accounts";
import { mailReady } from "@/server/mail";
import { devices } from "@/server/profile";
import { sessionToken } from "@/server/session";
import { ActionForm, Cancel, Confirm, DialogButton, PasswordField, Submit } from "./forms";
import { Field, field } from "./ui";

const line = "flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-line py-4";
const Buttons = ({ save }: { save: string }) => <div className="flex justify-end gap-2"><Cancel /><Submit busy="Saving">{save}</Submit></div>;

/** Someone's own name, sign-in and devices. */
export async function Account({ viewer, owner }: { viewer: Viewer; owner: string }) {
  const list = await devices(viewer, (await sessionToken()) ?? "");
  const today = dayIn(viewer.timezone);
  const others = list.filter((d) => !d.here).length;
  return (
    <section aria-labelledby="account">
      <h2 id="account" className="text-lg">Your account</h2>
      <ul className="mt-2 border-t border-line">
        {viewer.role !== "client" && (
          <li className={line}>
            <div className="min-w-0"><p className="font-semibold">Name</p><p className="break-words text-soft">{viewer.name}</p></div>
            <DialogButton title="Change your name" trigger="Change" label="Change your name">
              <ActionForm action={changeNameAction} className="space-y-5">
                <Field label="Name"><input name="name" required maxLength={80} autoComplete="name" defaultValue={viewer.name} className={field} /></Field>
                <Buttons save="Save name" />
              </ActionForm>
            </DialogButton>
          </li>
        )}
        <li className={line}>
          <div className="min-w-0"><p className="font-semibold">Email</p><p className="break-all text-soft">{viewer.email}</p>{viewer.role !== "owner" && <p className="text-[0.8125rem] text-muted">To change it, ask {owner}.</p>}</div>
          {viewer.role === "owner" && (
            <DialogButton title="Change your email" trigger="Change" label="Change your email">
              <ActionForm action={changeOwnEmailAction} className="space-y-5">
                <Field label="New email" hint="You sign in with it from then on. Check it for typos: links for a forgotten password go there."><input name="email" type="email" required autoComplete="email" className={field} /></Field>
                <PasswordField name="password" label="Your password" autoComplete="current-password" />
                <Buttons save="Save email" />
              </ActionForm>
            </DialogButton>
          )}
        </li>
        <li className={line}>
          <div><p className="font-semibold">Password</p><p className="text-soft">For signing in. The vault has its own.</p></div>
          <DialogButton title="Change your password" trigger="Change" label="Change your password">
            <ActionForm action={changePasswordAction} className="space-y-5">
              <input type="email" value={viewer.email} readOnly hidden autoComplete="username" />
              <PasswordField name="current" label="Password you have now" autoComplete="current-password" hint={mailReady() ? undefined : `Forgot it? Ask ${viewer.role === "owner" ? "whoever looks after the app" : owner} for a new link.`} />
              <PasswordField name="password" label="New password" autoComplete="new-password" minLength={MIN_PASSWORD} hint={`At least ${MIN_PASSWORD} characters. You’re signed out on your other devices.`} />
              <Buttons save="Save password" />
            </ActionForm>
          </DialogButton>
        </li>
        <li className={line}>
          <div className="min-w-0">
            <p className="font-semibold">Where you’re signed in</p>
            <ul>{list.slice(0, 10).map((d, i) => <li key={i} className="text-soft">{d.device}{d.here ? ", this device" : `, since ${momentWithin(d.since, viewer.timezone, today)}`}</li>)}</ul>
            {list.length > 10 && <p className="text-muted">And {list.length - 10} more.</p>}
          </div>
          {others > 0 && <Confirm trigger="Sign out the others" look="plain" title="Sign out everywhere else?" message="Every device except this one has to sign in again. If you don’t recognise one, change your password as well." confirm="Sign out the others" action={signOutOthersAction} values={{}} />}
        </li>
      </ul>
    </section>
  );
}
