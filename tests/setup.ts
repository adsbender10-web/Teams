import { getDb } from "@/db";
import { organisations, users } from "@/db/schema";
import { acceptInvite, viewerForToken, type Viewer } from "@/server/accounts";
import { addMember, inviteMember } from "@/server/people";
import { createWorkspace } from "@/server/workspaces";

export const PASSWORD = "a long test password";
let n = 0;

export async function join(token: string): Promise<Viewer> {
  return (await viewerForToken(await acceptInvite(token, PASSWORD)))!;
}

/** An agency with an owner, two clients who have signed in, and two team members on the first client. */
export async function agency(name = "Agency") {
  const tag = ++n;
  const db = await getDb();
  const [org] = await db.insert(organisations).values({ name: `${name} ${tag}` }).returning();
  const [row] = await db.insert(users).values({ orgId: org!.id, name: "Atul", email: `owner${tag}@test.example`, role: "owner" }).returning();
  const owner: Viewer = { id: row!.id, orgId: org!.id, orgName: org!.name, timezone: org!.timezone, name: "Atul", email: row!.email, role: "owner", jobTitle: null };
  const make = async (client: string) => {
    const made = await createWorkspace(owner, { name: client, project: "App", colour: "#2F5FE3", launchOn: "", clientEmail: `${client}${tag}@test.example` });
    return { id: made.id, client: await join(made.inviteToken!) };
  };
  const ralvon = await make("ralvon");
  const kite = await make("kite");
  const ekansh = await join(await inviteMember(owner, { name: "Ekansh", email: `ekansh${tag}@test.example`, jobTitle: "Developer" }));
  const ashutosh = await join(await inviteMember(owner, { name: "Ashutosh", email: `ashutosh${tag}@test.example`, jobTitle: "Developer" }));
  await addMember(owner, ralvon.id, ekansh.id);
  await addMember(owner, ralvon.id, ashutosh.id);
  return { owner, ralvon, kite, ekansh, ashutosh };
}

export const file = (name: string, content: string | Uint8Array<ArrayBuffer> = "hello") => ({ name, body: new Blob([content]).stream() as ReadableStream<Uint8Array> });
