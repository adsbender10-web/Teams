"use client";

import { Eye, EyeOff, FileText, Globe, KeyRound } from "lucide-react";
import { useEffect, useState } from "react";
import { addItemAction, deleteItemAction, openSecretAction, updateItemAction } from "@/app/actions";
import { openItem, sealItem, type ItemLabel, type ItemSecret } from "@/lib/vault";
import { ActionForm, Cancel, Confirm, CopyButton, DialogButton, Submit } from "./forms";
import { Glide } from "./glide";
import { button, cx, Field, field } from "./ui";

export type VaultItem = { id: string; label: string; from: string; canEdit: boolean; seenBy: string[] };
export type OpenLabel = ItemLabel | "broken";
const KIND = {
  login: { label: "Login", icon: Globe }, key: { label: "API key", icon: KeyRound }, text: { label: "Text", icon: FileText },
} as const;

const SHOW_SECONDS = 60;
const KINDS = Object.keys(KIND) as ItemLabel["kind"][];
const mono = cx(field, "font-mono text-[0.8125rem]");
const quiet = { autoComplete: "off", spellCheck: false, autoCapitalize: "none", autoCorrect: "off" } as const;

/** Adds a secret, or edits one that is open. Nothing leaves this form unsealed. */
export function ItemForm({ workspaceId, getKey, item, hint, onSaved }: {
  workspaceId: string; getKey: () => Promise<{ key: CryptoKey } | { error: string }>; item?: { id: string; label: ItemLabel; secret: ItemSecret }; hint?: string; onSaved?: () => void;
}) {
  const [kind, setKind] = useState<ItemLabel["kind"]>(item?.label.kind ?? "login");
  const was = item?.secret;
  return (
    <ActionForm className="space-y-5" action={async (form) => {
      const get = (name: string) => String(form.get(name) ?? "");
      const label: ItemLabel = { name: get("name").trim(), kind };
      // Passwords are kept exactly as typed, except for stray line ends from pasting.
      const secret: ItemSecret = { value: kind === "text" ? get("value") : get("value").replace(/[\r\n]+$/, ""), ...(kind === "login" ? { username: get("username").trim(), url: get("url").trim() } : {}) };
      if (!label.name) return { error: "Give it a name." };
      if (!secret.value.trim()) return { error: "There’s nothing to lock away yet." };
      const got = await getKey();
      if ("error" in got) return got;
      const id = item?.id ?? crypto.randomUUID();
      const sealedLabel = await sealItem(got.key, workspaceId, id, "label", label);
      const changed = !was || was.value !== secret.value || (was.username ?? "") !== (secret.username ?? "") || (was.url ?? "") !== (secret.url ?? "");
      const sealed = changed ? await sealItem(got.key, workspaceId, id, "secret", secret) : undefined;
      const result = await (item ? updateItemAction(workspaceId, id, sealedLabel, sealed) : addItemAction(workspaceId, { id, label: sealedLabel, secret: sealed }));
      if (!result.error) onSaved?.();
      return result;
    }}>
      <fieldset>
        <legend className="mb-1.5 font-medium">What is it?</legend>
        <div className="rounded-full bg-ink/10 p-1"><Glide on={kind} highlight="rounded-full bg-action" className="grid grid-cols-3">
          {KINDS.map((k) => (
            <label key={k} data-choice data-on={kind === k || undefined} className={cx("rounded-full px-1 py-1.5 text-center font-medium has-focus-visible:outline-2 has-focus-visible:outline-action", kind === k ? "text-on-action" : "text-soft hover:text-ink")}>
              <input type="radio" name="kind" checked={kind === k} onChange={() => setKind(k)} className="sr-only" />{KIND[k].label}
            </label>
          ))}
        </Glide></div>
      </fieldset>
      <Field label="Name" hint="Such as Hosting account, or Payment gateway test key."><input name="name" required maxLength={100} defaultValue={item?.label.name} {...quiet} autoCapitalize="sentences" className={field} /></Field>
      {kind === "login" && <Field label="Email or username"><input name="username" maxLength={200} defaultValue={was?.username} {...quiet} className={field} /></Field>}
      {kind === "text"
        ? <Field label="Text" hint="Notes, or a whole settings file."><textarea key="text" name="value" required rows={8} maxLength={30_000} defaultValue={was?.value} {...quiet} className={mono} /></Field>
        : <Field label={kind === "login" ? "Password" : "Key"}><input key="line" name="value" required maxLength={5000} defaultValue={was?.value} {...quiet} className={mono} /></Field>}
      {kind === "login" && <Field label="Where to sign in" hint="Optional."><input name="url" maxLength={500} defaultValue={was?.url} {...quiet} className={field} /></Field>}
      {hint && <p className="text-soft">{hint}</p>}
      <div className="flex justify-end gap-2"><Cancel /><Submit busy="Locking…">{item ? "Save changes" : "Lock it away"}</Submit></div>
    </ActionForm>
  );
}

export function SecretRow({ item, name, workspaceId, vaultKey }: { item: VaultItem; name: OpenLabel | undefined; workspaceId: string; vaultKey: CryptoKey }) {
  const [secret, setSecret] = useState<ItemSecret>();
  const [left, setLeft] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const open = Boolean(secret);

  useEffect(() => {
    if (!open) return;
    const until = Date.now() + SHOW_SECONDS * 1000;
    setLeft(SHOW_SECONDS);
    const timer = setInterval(() => {
      // Stay open while the edit window is up, or typing would be lost.
      if (document.querySelector("dialog[open]")) return;
      const seconds = Math.ceil((until - Date.now()) / 1000);
      if (seconds > 0) setLeft(seconds); else setSecret(undefined);
    }, 1000);
    return () => clearInterval(timer);
  }, [open]);

  async function show() {
    setBusy(true);
    setError("");
    try {
      const result = await openSecretAction(workspaceId, item.id);
      if (result.sealed) setSecret(await openItem(vaultKey, workspaceId, item.id, "secret", result.sealed));
      else setError(result.error ?? "That didn’t open. Try again.");
    } catch {
      setError("That didn’t open. Try again.");
    }
    setBusy(false);
  }

  if (!name) return <li className="h-[3.75rem] border-b border-line" />;
  if (name === "broken") return <li className="border-b border-line py-3 text-soft">An item from {item.from} can’t be opened. It may have been damaged or changed.</li>;
  const Icon = KIND[name.kind].icon;
  return (
    <li className={cx(open ? "rounded-lg bg-tint p-3" : "border-b border-line py-3")}>
      <div className="flex items-center gap-3">
        <Icon className={cx("size-[1.125rem] shrink-0", open ? "text-client-ink" : "text-soft")} aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="font-medium break-words">{name.name}</p>
          <p className="text-[0.8125rem] text-muted">{KIND[name.kind].label} from {item.from}</p>
        </div>
        {!open && <span aria-hidden="true" className="hidden tracking-[0.2em] text-soft sm:block">●●●●●●●</span>}
        <button type="button" disabled={busy} aria-expanded={open} aria-label={`${open ? "Hide" : "Show"} ${name.name}`} onClick={() => open ? setSecret(undefined) : void show()} className={button(open ? "plain" : "quiet")}>
          {open ? <><EyeOff />Hide</> : <><Eye />Show</>}
        </button>
      </div>
      {error && <p role="alert" className="mt-2 text-alert">{error}</p>}
      {item.seenBy.length > 0 && <p className="mt-2 text-alert sm:ml-[1.875rem]">{item.seenBy.join(" and ")} {item.seenBy.length === 1 ? "knows this and no longer has" : "know this and no longer have"} access. Change it where it’s used, then update it here.</p>}
      {secret && (
        <div className="mt-3 rounded-md bg-surface p-3">
          {secret.username && <Line label="Email or username" value={secret.username} />}
          <Line label={{ login: "Password", key: "Key", text: "Text" }[name.kind]} value={secret.value} block={name.kind === "text"} />
          {secret.url && <Line label="Where to sign in" value={secret.url} />}
          <div className="mt-2 flex flex-wrap items-center gap-1 border-t border-line pt-2 max-sm:[&_button]:-ml-3.5 max-sm:[&_button]:mr-3">
            <span className="w-full text-[0.8125rem] text-muted sm:mr-auto sm:w-auto">Hides again in {left} seconds</span>
            {item.canEdit && <>
              <DialogButton look="quiet" trigger="Edit" title={`Edit ${name.name}`} label={`Edit ${name.name}`}><ItemForm workspaceId={workspaceId} getKey={async () => ({ key: vaultKey })} item={{ id: item.id, label: name, secret }} onSaved={() => setSecret(undefined)} /></DialogButton>
              <Confirm trigger="Delete" title={`Delete ${name.name}?`} label={`Delete ${name.name}`} message="It’s wiped for everyone and can’t be brought back." confirm="Delete" action={deleteItemAction} values={{ workspaceId, itemId: item.id }} />
            </>}
          </div>
        </div>
      )}
    </li>
  );
}

function Line({ label, value, block }: { label: string; value: string; block?: boolean }) {
  return (
    <div className="flex items-start gap-3 py-1">
      <div className="min-w-0 flex-1">
        <p className="text-[0.8125rem] text-muted">{label}</p>
        <p className={cx("font-mono text-[0.8125rem] leading-relaxed break-all", block && "max-h-64 overflow-y-auto whitespace-pre-wrap")}>{value}</p>
      </div>
      <CopyButton text={value} look="quiet">Copy</CopyButton>
    </div>
  );
}
