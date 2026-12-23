import type { Metadata } from "next";
import { VaultPage } from "@/components/vault-page";
import { clientWorkspace } from "../../client";

export const metadata: Metadata = { title: "Vault" };

export default async function ClientVault() {
  const { viewer, workspace } = await clientWorkspace();
  return <div className="mx-auto flex w-full max-w-[84rem] flex-1 flex-col lg:px-1"><VaultPage viewer={viewer} workspace={workspace} /></div>;
}
