"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { acceptOwnershipAction, cancelHandoverAction, finishHandoverAction, offerOwnershipAction, startAgainAction, type Result } from "@/app/actions";
import { changeRecoveryKey, makeKeys, newRecoveryKey, receiveKey, shareKey, unlock, WrongKey, type SealedKeys } from "@/lib/vault";
import { ActionForm, Cancel, Confirm, DialogButton, PasswordField, Submit } from "./forms";
import { Avatar, button, Empty } from "./ui";
import { Code, NewPasswordFields, newPassword, RecoveryKey, savedCheck, SavedField, text, trying } from "./vault";
import { keepUnlocked, useVaultSession } from "./vault-session";

const WRONG_VAULT_PASSWORD = "That isn’t your vault password. It’s different from the one you sign in with.";

function Page({ title, children }: { title: string; children: ReactNode }) {
  return <div className="max-w-xl px-5 py-7 lg:px-9"><h1 className="text-[2rem] sm:text-[2.5rem]">{title}</h1><div className="mt-3">{children}</div></div>;
}
const List = ({ children }: { children: ReactNode }) => <ul className="mt-3 list-disc space-y-1.5 pl-5 text-soft marker:text-edge">{children}</ul>;

/** Looks again now and then, so the next step appears by itself once the other person has done theirs. */
function useLookAgain() {
  const router = useRouter();
  useEffect(() => { const timer = setInterval(() => { if (!document.hidden) router.refresh(); }, 15_000); return () => clearInterval(timer); }, [router]);
}

type OwnerProps = {
  me: string; agency: string; people: { id: string; name: string; jobTitle: string | null }[];
  offer: { id: string; name: string; ready: boolean; publicKey: string | null } | null;
  keys: SealedKeys | null; vaults: { id: string; name: string; sealedKey: string | null }[];
};

/** The owner's side: choose someone, wait for them, then finish. */
export function HandOver(props: OwnerProps) {
  const { agency, people, offer, keys } = props;
  if (offer?.ready) return <Finish {...props} offer={offer} />;
  if (offer) return <WaitingFor name={offer.name} />;
  return (
    <Page title="Hand over ownership">
      <p className="text-soft">Make someone on your team the owner of {agency}. Nothing changes until they accept and you confirm.</p>
      <h2 className="mt-7 text-lg">What changes</h2>
      <List>
        <li>They see every client, and decide who else sees what. Clients see their name instead of yours.</li>
        <li>You become a team member. You stay on every client with Tasks, Documents and Details, until they change that.</li>
        {keys && <li>They can open every client’s vault. You can’t any more, unless they let you back in.</li>}
        <li>Only they can give it back.</li>
      </List>
      <h2 className="mt-8 text-lg">Who takes over?</h2>
      {people.length ? (
        <ActionForm action={offerOwnershipAction} className="mt-3">
          <div className="border-t border-line">
            {people.map((p) => (
              <label key={p.id} className="flex cursor-pointer items-center gap-3 border-b border-line py-3">
                <input type="radio" name="userId" value={p.id} required className="size-4 accent-action" />
                <Avatar name={p.name} /><span><span className="block font-medium">{p.name}</span>{p.jobTitle && <span className="block text-[0.8125rem] text-muted">{p.jobTitle}</span>}</span>
              </label>
            ))}
          </div>
          <Submit className="mt-5" busy="Asking…">Ask them to take over</Submit>
        </ActionForm>
      ) : <Empty title="Nobody can take over yet">Invite them on the <Link href="/team" className="font-medium text-action underline">Team page</Link> first. Once they’ve chosen a password, they show up here.</Empty>}
    </Page>
  );
}

function WaitingFor({ name }: { name: string }) {
  useLookAgain();
  return (
    <Page title={`Waiting for ${name}`}>
      <p className="text-soft">{name} has a message in their inbox asking them to accept. You’re still the owner, and everything works as before.</p>
      <p className="mt-3 text-soft">Once they accept, you’ll finish it here.</p>
      <div className="mt-6"><TakeBack name={name} /></div>
    </Page>
  );
}
/** Loads the whole page again, so pop-ups about the offer and an unlocked vault key don't stay behind in this tab. */
function startOver() {
  window.location.assign("/week");
  return new Promise<Result>(() => {}); // Stays busy until the page is gone.
}
const TakeBack = ({ name }: { name: string }) => <Confirm trigger="Take back the offer" look="plain" title="Take back the offer?" message={`${name} can’t become the owner unless you ask again. Nothing else changes.`} confirm="Take it back" action={cancelHandoverAction} values={{}} />;

function Finish({ me, agency, offer, keys, vaults }: OwnerProps & { offer: NonNullable<OwnerProps["offer"]> }) {
  const { name, publicKey } = offer;
  const session = useVaultSession();
  const withVaults = vaults.length > 0;

  /** Opens each vault's key here and seals it again for the new owner. The server only sees the sealed ones. */
  async function sealAll(password: string): Promise<{ shares: unknown[] } | { error: string }> {
    const privateKey = await unlock(me, keys!, { password });
    const shares = [];
    for (const v of vaults) {
      try {
        if (!v.sealedKey) throw new WrongKey();
        shares.push({ workspaceId: v.id, userId: offer.id, publicKey, sealedKey: await shareKey(await receiveKey(privateKey, v.sealedKey, v.id, true), publicKey!, v.id) });
      } catch (error) {
        if (error instanceof WrongKey) return { error: `The key to ${v.name}’s vault doesn’t open, so nothing was handed over. Someone needs to check the stored data first.` };
        throw error;
      }
    }
    return { shares };
  }
  const finish = (form: FormData) => trying(async (): Promise<Result> => {
    const sealed = withVaults ? await sealAll(text(form, "vault-password")) : { shares: [] };
    if ("error" in sealed) return sealed;
    const result = await finishHandoverAction(text(form, "password"), sealed.shares);
    return result.error ? result : startOver();
  }, WRONG_VAULT_PASSWORD);

  if (withVaults && session === "loading") return null;
  if (withVaults && session === "unsupported") return <Page title={`Make ${name} the owner`}><p className="text-soft">Open this site at an address that starts with https://, in an up-to-date browser. Without that, this browser can’t pass on the vaults.</p></Page>;
  // The form starts over if their key changes, because the ticked box was about the old code.
  return (
    <Page title={`Make ${name} the owner`}>
      <p className="text-soft">{name} accepted. When you confirm, {name} owns {agency} and you become a team member, straight away. Only {name} can undo it.</p>
      <ActionForm key={publicKey} action={finish} className="mt-7 space-y-7">
        {withVaults && (
          <section>
            <h2 className="text-lg">Check it’s really them</h2>
            <p className="mt-1 text-soft">{name} will be able to open every client’s vault. Call them and ask for the security code on their Ownership page. It should be:</p>
            <Code publicKey={publicKey!} className="mt-3 text-lg" />
            <p className="mt-3 text-soft">If it’s different, stop. Someone else may be using their account.</p>
            <label className="mt-4 flex items-start gap-2.5"><input type="checkbox" required className="mt-0.5 size-4 accent-action" /><span>I called {name}, and the code matches</span></label>
          </section>
        )}
        <section className="space-y-5">
          <h2 className="text-lg">Confirm it’s you</h2>
          {withVaults && <PasswordField name="vault-password" label="Vault password" autoComplete="off" hint={`Used in this browser to pass on the ${vaults.length === 1 ? `key to ${vaults[0]!.name}’s vault` : `keys to all ${vaults.length} vaults`}. It isn’t sent anywhere. If you forgot it, use your recovery key on any client’s Vault page first.`} />}
          <PasswordField name="password" label="The password you sign in with" autoComplete="current-password" />
        </section>
        <div className="flex flex-wrap gap-2"><Submit busy="Handing over…">Make {name} the owner</Submit></div>
      </ActionForm>
      <div className="mt-8 border-t border-line pt-5"><TakeBack name={name} /></div>
    </Page>
  );
}

type MemberProps = { me: string; agency: string; owner: string; withVault: boolean; ready: boolean; keys: SealedKeys | null };

/** The side of the person who was asked. */
export function AcceptOwnership({ me, agency, owner, withVault, ready, keys }: MemberProps) {
  if (ready) return <Accepted me={me} owner={owner} keys={withVault ? keys : null} />;
  return (
    <Page title={`Become the owner of ${agency}?`}>
      <p className="text-soft">{owner} wants to hand {agency} over to you.</p>
      <List>
        <li>You’ll see every client, and decide who else sees what. Clients see your name.</li>
        <li>You can add and remove people, clients and tasks.</li>
        {withVault && <li>You’ll be able to open every client’s vault, and you’re the one who lets others in.</li>}
        <li>{owner} becomes a team member. If you have a shift, it ends, because owners don’t clock in.</li>
      </List>
      {withVault ? <AcceptWithVault me={me} owner={owner} keys={keys} /> : <ActionForm action={() => acceptOwnershipAction({})} className="mt-7"><Submit busy="Accepting…">Accept</Submit></ActionForm>}
      <div className="mt-8 border-t border-line pt-5"><SayNo owner={owner} /></div>
    </Page>
  );
}
const SayNo = ({ owner }: { owner: string }) => <Confirm trigger="Say no" look="plain" title="Say no to this?" message={`${owner} stays the owner and will be told. Nothing else changes.`} confirm="Say no" action={async () => { const result = await cancelHandoverAction(); return result.error ? result : startOver(); }} values={{}} />;

function Accepted({ me, owner, keys }: { me: string; owner: string; keys: SealedKeys | null }) {
  useLookAgain();
  const session = useVaultSession();
  const checked = keys && typeof session === "object" && session.userId === me && session.publicKey === keys.publicKey;
  return (
    <Page title={`Waiting for ${owner}`}>
      <p className="text-soft">You accepted. {owner} has one last step, and then you’re the owner. You’ll get a message.</p>
      {keys && <p className="mt-5 text-soft">{owner} should call you and ask for your security code, to be sure it’s you{checked ? ":" : "."}</p>}
      {checked && <Code publicKey={keys.publicKey} className="mt-2 text-lg" />}
      {keys && session === "locked" && (
        <ActionForm className="mt-5 space-y-5" action={(form) => trying(async () => keepUnlocked(me, keys.publicKey, await unlock(me, keys, { password: text(form, "vault-password") })), WRONG_VAULT_PASSWORD)}>
          <PasswordField name="vault-password" label="Vault password" autoComplete="off" />
          <Submit busy="Checking…">Show my security code</Submit>
        </ActionForm>
      )}
      <div className="mt-7"><SayNo owner={owner} /></div>
    </Page>
  );
}

/** An owner needs a recovery key, because nobody else could let them back in. Everything is made in this browser. */
function AcceptWithVault({ me, owner, keys }: { me: string; owner: string; keys: SealedKeys | null }) {
  const session = useVaultSession();
  const [step, setStep] = useState<{ password: string; recoveryKey: string }>();
  if (session === "loading") return null;
  if (session === "unsupported") return <p className="mt-6 text-soft">To accept, open this site at an address that starts with https://, in an up-to-date browser. Without that, this browser can’t lock anything.</p>;

  if (step) {
    return (
      <section className="mt-8">
        <h2 className="text-lg">Save your recovery key</h2>
        <p className="mt-1 text-soft">This is the only way back in if you forget your vault password. Once you’re the owner, nobody can let you back in. If you lose both, every vault stays shut for you. Not even we can open them.</p>
        <RecoveryKey value={step.recoveryKey} />
        <p className="mt-3 text-soft">Write it down or keep it in a password manager, away from this computer. It won’t be shown again.</p>
        <ActionForm key="save" className="mt-6 space-y-5" action={async (form) => savedCheck(form, step.recoveryKey) ?? trying(async () => {
          if (keys) return acceptOwnershipAction({ recovery: (await changeRecoveryKey(me, keys, { password: step.password }, step.recoveryKey)).recovery });
          const made = await makeKeys(me, step.password, step.recoveryKey);
          const result = await acceptOwnershipAction({ keys: made.keys });
          if (!result.error) keepUnlocked(me, made.keys.publicKey, made.privateKey);
          return result;
        }, WRONG_VAULT_PASSWORD)}>
          <SavedField />
          <div className="flex gap-2"><Submit busy="Accepting…">I’ve saved it, accept</Submit><button type="button" className={button("quiet")} onClick={() => setStep(undefined)}>Back</button></div>
        </ActionForm>
      </section>
    );
  }
  return (
    <section className="mt-8">
      <h2 className="text-lg">{keys ? "Type your vault password" : "Choose a vault password"}</h2>
      <p className="mt-1 text-soft">{keys ? "The one you already use for the vault. Next, you’ll save a recovery key." : "Clients’ logins and API keys are locked with it. It’s never sent to us, so we can’t look it up for you. Next, you’ll save a recovery key."}</p>
      <ActionForm key="choose" className="mt-5 space-y-5" action={(form) => trying(async () => {
        const chosen = keys ? { password: text(form, "current") } : newPassword(form);
        if ("error" in chosen) return chosen;
        if (keys) keepUnlocked(me, keys.publicKey, await unlock(me, keys, chosen));
        setStep({ password: chosen.password, recoveryKey: newRecoveryKey() });
      }, WRONG_VAULT_PASSWORD)}>
        {keys ? <PasswordField name="current" label="Vault password" autoComplete="off" /> : <NewPasswordFields />}
        <Submit busy="Checking…">Next, save a recovery key</Submit>
      </ActionForm>
      {keys && (
        <div className="mt-3">
          <DialogButton trigger="I forgot it" title="Start again with a new password?" className={button("quiet", "-ml-3.5")}>
            <ActionForm action={startAgainAction}>
              <p className="text-soft">You’ll choose a new vault password here. Until the handover is finished, you can’t open any vault unless {owner} lets you back in. Nothing in them is lost.</p>
              <div className="mt-6 flex justify-end gap-2"><Cancel /><Submit>Start again</Submit></div>
            </ActionForm>
          </DialogButton>
        </div>
      )}
    </section>
  );
}
