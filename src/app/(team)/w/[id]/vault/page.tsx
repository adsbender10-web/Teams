import type { Metadata } from "next";
import { VaultPage } from "@/components/vault-page";
import { requireSection, requireTeam } from "@/server/session";

export const metadata: Metadata = { title: "Vault" };

export default async function Vault({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await requireTeam();
  const { workspace } = await requireSection(viewer, (await params).id, "vault");
  return <VaultPage viewer={viewer} workspace={workspace} />;
}
