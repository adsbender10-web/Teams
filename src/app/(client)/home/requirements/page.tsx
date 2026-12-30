import type { Metadata } from "next";
import { AskedFor, AskFor } from "@/components/requirement-form";
import { ownerName } from "@/server/people";
import { listRequirements } from "@/server/requirements";
import { clientWorkspace } from "../../client";

export const metadata: Metadata = { title: "Requirements" };

export default async function ClientRequirements() {
  const { viewer, workspace } = await clientWorkspace();
  const [items, owner] = await Promise.all([listRequirements(viewer, workspace.id), ownerName(viewer)]);
  return (
    <div className="mx-auto w-full max-w-3xl px-5 py-9">
      <h1 className="mb-4 text-[2rem] sm:text-[2.5rem]">What do you need?</h1>
      <AskFor workspaceId={workspace.id} owner={owner} />
      {items.length > 0 && <><h2 className="mt-9 mb-1 text-lg">What you’ve asked for</h2><AskedFor items={items} owner={owner} timezone={viewer.timezone} /></>}
    </div>
  );
}
