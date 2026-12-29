import { Mail } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Logo } from "@/components/logo";
import { SignOut } from "@/components/sign-out";
import { Tabs } from "@/components/tabs";
import { clientColour } from "@/components/ui";
import { clientOrLead } from "./client";

const BILLING = { href: "/home/billing", label: "Billing", within: true };

export default async function ClientLayout({ children }: { children: ReactNode }) {
  const { workspace } = await clientOrLead();
  return (
    <div style={clientColour(workspace.colour)} className="flex min-h-dvh flex-col">
      <header className="on-dark bg-client text-white print:hidden">
        <div className="mx-auto flex max-w-[84rem] flex-wrap items-center gap-x-8 px-5 pt-4 md:py-4 lg:px-10">
          <Link href="/home" className="mr-auto rounded-sm"><Logo className="h-6" /></Link>
          <div className="-mr-2 flex md:order-last"><Link href="/home/settings" aria-label="Email settings" title="Email settings" className="rounded-md p-2 hover:bg-white/15"><Mail className="size-5" /></Link><SignOut className="rounded-md p-2 hover:bg-white/15" /></div>
          <div className="w-full md:w-auto"><Tabs onColour items={workspace.lead ? [BILLING] : [{ href: "/home", label: "Home" }, { href: "/home/requirements", label: "Requirements" }, { href: "/home/documents", label: "Documents" }, BILLING, { href: "/home/vault", label: "Vault" }]} /></div>
        </div>
      </header>
      <main className="flex flex-1 flex-col">{children}</main>
    </div>
  );
}
