import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { requireClient } from "@/server/session";
import { accessTo } from "@/server/access";
import { listWorkspaces } from "@/server/workspaces";

/** A client's one workspace, or a lead's. Shared by the header and the page, but looked up once per visit. */
export const clientOrLead = cache(async () => {
  const viewer = await requireClient();
  const [first] = await listWorkspaces(viewer);
  const access = first && (await accessTo(viewer, first.id));
  if (!access) notFound();
  return { viewer, workspace: access.workspace };
});

/** For pages only clients have. Leads go to their quotations. */
export async function clientWorkspace() {
  const both = await clientOrLead();
  if (both.workspace.lead) redirect("/home/billing");
  return both;
}
