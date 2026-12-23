import { redirect } from "next/navigation";
import { Empty } from "@/components/ui";
import { SECTIONS } from "@/lib/labels";
import { requireSection, requireTeam } from "@/server/session";

export default async function WorkspaceStart({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { can } = await requireSection(await requireTeam(), id);
  const first = SECTIONS.find((s) => can[s]);
  if (first) redirect(`/w/${id}/${first}`);
  return <div className="px-5 lg:px-9"><Empty title="Nothing is switched on for you here yet">Ask the owner to give you access to tasks, documents or details.</Empty></div>;
}
