import { Video } from "lucide-react";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { StagePicker } from "@/components/controls";
import { Tabs } from "@/components/tabs";
import { button, clientColour, Dot } from "@/components/ui";
import { SECTION_LABEL, SECTIONS, STAGE_LABEL } from "@/lib/labels";
import { requireSection, requireTeam } from "@/server/session";

export default async function WorkspaceLayout({ children, params }: { children: ReactNode; params: Promise<{ id: string }> }) {
  const viewer = await requireTeam();
  const { workspace: w, can } = await requireSection(viewer, (await params).id);
  const owner = viewer.role === "owner";
  if (w.lead) redirect("/billing/leads"); // Not a client yet, so there is no workspace to show.
  const tabs = SECTIONS.filter((s) => can[s]).map((s) => ({ href: `/w/${w.id}/${s}`, label: SECTION_LABEL[s] }));
  if (owner || tabs.length) tabs.push({ href: `/w/${w.id}/activity`, label: "Activity" });
  if (owner) tabs.push({ href: `/w/${w.id}/billing`, label: "Billing" });
  if (owner) tabs.push({ href: `/w/${w.id}/people`, label: "People" });
  return (
    <div style={clientColour(w.colour)} className="flex min-h-full flex-col xl:h-[calc(100dvh-1rem)]">
      <header className="m-2 rounded-lg bg-tint px-4 pt-5 pb-3 lg:rounded-[1.125rem] lg:px-7 lg:pt-7 lg:pb-4">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <h1 className="flex min-w-0 items-center gap-3 text-[2rem] sm:text-[2.5rem]">
            <Dot colour={w.colour} className="size-6 ring-1 ring-ink/20" />
            <span className="min-w-0 break-words">{w.name} <span className="ml-1 text-ink/60">{w.project}</span></span>
          </h1>
          <div className="flex items-start gap-2.5">
            {owner ? <StagePicker workspaceId={w.id} stage={w.stage} /> : <span className="py-2 font-medium">{STAGE_LABEL[w.stage]}</span>}
            {w.meetUrl && <a href={w.meetUrl} target="_blank" rel="noreferrer" className={button()}><Video />Join call</a>}
          </div>
        </div>
        <Tabs items={tabs} />
      </header>
      {children}
    </div>
  );
}
