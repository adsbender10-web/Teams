import { clock, dayIn, longDate, shortDate } from "@/lib/dates";
import type { Viewer } from "@/server/accounts";
import type { Workspace } from "@/server/access";
import { workspacePeople } from "@/server/people";
import { orNotFound } from "@/server/session";
import { vaultPage } from "@/server/vault";
import { Vault } from "./vault";

/** Gathers what this person may have, all of it still sealed, and hands it to their browser to open. */
export async function VaultPage({ viewer, workspace }: { viewer: Viewer; workspace: Workspace }) {
  const [data, everyone] = await Promise.all([
    orNotFound(vaultPage(viewer, workspace.id)), viewer.role === "owner" ? workspacePeople(viewer, workspace.id) : null,
  ]);
  const today = dayIn(viewer.timezone);
  const on = (at: Date) => longDate(dayIn(viewer.timezone, at), today);
  return (
    <Vault
      me={{ id: viewer.id, role: viewer.role }}
      workspace={{ id: workspace.id, name: workspace.name }}
      keys={data.keys} sealedKey={data.sealedKey} started={data.started} owner={data.owner}
      items={data.items.map(({ id, label, by, byId, createdAt, canEdit }) => ({
        id, label, canEdit, from: `${byId === viewer.id ? "you" : by}, ${on(createdAt)}`, seenBy: data.exposed.filter((e) => e.itemId === id).map((e) => e.name),
      }))}
      people={data.people.map(({ since, ...p }) => ({ ...p, since: since && on(since) }))}
      others={everyone?.team.filter((p) => !p.vault).map(({ id, name }) => ({ id, name })) ?? []}
      log={data.log.map((l) => ({ id: l.id, itemId: l.itemId, label: l.label, who: l.whoId === viewer.id ? "You" : l.who, when: `${shortDate(dayIn(viewer.timezone, l.at), today)}, ${clock(l.at, viewer.timezone)}` }))}
    />
  );
}
