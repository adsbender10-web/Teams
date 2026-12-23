import type { Metadata } from "next";
import { Documents } from "@/components/documents";
import { clientWorkspace } from "../../client";

export const metadata: Metadata = { title: "Documents" };

export default async function ClientDocuments({ searchParams }: { searchParams: Promise<{ file?: string; search?: string }> }) {
  const [{ viewer, workspace }, { file, search }] = await Promise.all([clientWorkspace(), searchParams]);
  return (
    <div className="flex flex-1 flex-col xl:h-0">
      <Documents viewer={viewer} workspaceId={workspace.id} client={workspace.name} path="/home/documents" openId={file} search={search} />
    </div>
  );
}
