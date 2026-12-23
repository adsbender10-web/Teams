import type { Metadata } from "next";
import { Documents } from "@/components/documents";
import { requireSection, requireTeam } from "@/server/session";

export const metadata: Metadata = { title: "Documents" };

export default async function DocumentsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ file?: string; search?: string }> }) {
  const [{ id }, { file, search }] = await Promise.all([params, searchParams]);
  const viewer = await requireTeam();
  const { workspace } = await requireSection(viewer, id, "documents");
  return <Documents viewer={viewer} workspaceId={id} client={workspace.name} path={`/w/${id}/documents`} openId={file} search={search} />;
}
