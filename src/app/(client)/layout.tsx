import { Settings } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Logo } from "@/components/logo";
import { PushKeeper } from "@/components/push";
import { SignOut } from "@/components/sign-out";
import { Tabs } from "@/components/tabs";
import { ThemeSwitch } from "@/components/theme-switch";
import { clientColour } from "@/components/ui";
import { currentBrand } from "@/server/session";
import { clientOrLead } from "./client";

const BILLING = { href: "/home/billing", label: "Billing", within: true };

export default async function ClientLayout({ children }: { children: ReactNode }) {
  const [{ viewer, workspace }, brand] = await Promise.all([clientOrLead(), currentBrand()]);
  return (
    <div style={clientColour(workspace.colour)} className="flex min-h-dvh flex-col">
      <header className="print:hidden">
        <div className="mx-auto flex max-w-[84rem] flex-wrap items-center gap-x-8 px-5 pt-4 pb-2 md:py-3.5 lg:px-10">
          <Link href="/home" className="mr-auto flex min-w-0 flex-1 rounded-sm md:flex-none"><Logo brand={brand} /></Link>
          <div className="-mr-2 flex md:order-last"><Link href="/home/settings" aria-label="Settings" title="Settings" className="rounded-full p-2.5 text-soft transition-colors hover:bg-ink/10 hover:text-ink"><Settings className="size-5" /></Link><ThemeSwitch className="rounded-full p-2.5 text-soft transition-colors hover:bg-ink/10 hover:text-ink" /><SignOut className="rounded-full p-2.5 text-soft transition-colors hover:bg-ink/10 hover:text-ink" /></div>
          <div className="w-full md:w-auto"><Tabs items={workspace.lead ? [BILLING] : [{ href: "/home", label: "Home" }, { href: "/home/requirements", label: "Requirements" }, { href: "/home/documents", label: "Documents" }, BILLING, { href: "/home/vault", label: "Vault" }]} /></div>
        </div>
      </header>
      <main className="flex flex-1 flex-col overflow-clip rounded-t-xl bg-page md:mx-2 md:mb-2 md:rounded-xl print:m-0 print:overflow-visible print:bg-white">{children}</main>
      <PushKeeper userId={viewer.id} />
    </div>
  );
}
