import { FileText, Video } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { AskedFor, AskFor } from "@/components/requirement-form";
import { Timeline } from "@/components/timeline";
import { button } from "@/components/ui";
import { UploadButton } from "@/components/upload";
import { clock, dayIn, longDate, shortDate } from "@/lib/dates";
import { count, type Stage } from "@/lib/labels";
import { listDocuments } from "@/server/documents";
import { ownerName } from "@/server/people";
import { listRequirements } from "@/server/requirements";
import { timeline, upcomingCall } from "@/server/workspaces";
import { clientWorkspace } from "../client";

export const metadata: Metadata = { title: "Home" };

const HEADLINE: Record<Stage, string> = { planning: "is being planned", development: "is in development", review: "is ready for you to review", live: "is live" };
/** "Payments app" reads as "payments app" in a sentence, but "CRM" stays as it is. */
const inSentence = (name: string) => /^[A-Z][a-z]/.test(name) ? name[0]!.toLowerCase() + name.slice(1) : name;

export default async function ClientHome() {
  const { viewer, workspace: w } = await clientWorkspace();
  const [steps, requirements, documents, owner] = await Promise.all([timeline(viewer, w), listRequirements(viewer, w.id), listDocuments(viewer, w.id), ownerName(viewer)]);
  const today = dayIn(viewer.timezone);
  const call = upcomingCall(w);
  const callDay = call && shortDate(dayIn(viewer.timezone, call.at), today).replace(/^T(oday|omorrow)/, "t$1");
  const notes = [
    w.launchOn && w.stage !== "live" && w.launchOn >= today && `Launch is planned for ${longDate(w.launchOn, today)}.`,
    call && `Next call with ${owner} is ${callDay} at ${clock(call.at, viewer.timezone)}.`,
  ].filter(Boolean).join(" ");

  return (
    <>
      <section className="bg-client text-white">
        <div className="mx-auto max-w-[84rem] px-5 pt-8 pb-10 lg:px-10">
          <div className="mb-9 flex flex-wrap items-center justify-between gap-5">
            <div className="max-w-2xl"><h1 className="text-[2rem] leading-tight break-words sm:text-[2.375rem]">Your {inSentence(w.project)} {HEADLINE[w.stage]}</h1>{notes && <p className="mt-2">{notes}</p>}</div>
            {w.meetUrl && <a href={w.meetUrl} target="_blank" rel="noreferrer" className={button("plain", "border-transparent")}><Video />Join call</a>}
          </div>
          <Timeline steps={steps} onColour />
        </div>
      </section>
      {w.waitingFor && <div className="bg-marigold"><p className="mx-auto max-w-[84rem] px-5 py-3 font-medium lg:px-10">{owner} is waiting for something from you: {w.waitingFor}</p></div>}
      <div className="mx-auto grid w-full max-w-[84rem] gap-x-14 gap-y-10 px-5 py-9 lg:grid-cols-[3fr_2fr] lg:px-10">
        <section>
          <h2 className="mb-3 text-xl">What do you need?</h2>
          <AskFor workspaceId={w.id} owner={owner} />
          <div className="mt-2"><AskedFor items={requirements.slice(0, 4)} owner={owner} timezone={viewer.timezone} /></div>
          {requirements.length > 4 && <Link href="/home/requirements" className={button("quiet", "mt-2 -ml-3")}>See all {requirements.length}</Link>}
        </section>
        <section>
          <div className="mb-1 flex items-start justify-between"><h2 className="text-xl">Documents</h2><UploadButton workspaceId={w.id} look="quiet">Upload</UploadButton></div>
          {!documents.length && <p className="text-soft">Nothing here yet. Upload your logo, brief or anything {owner} should see.</p>}
          <ul>
            {documents.slice(0, 5).map((d) => (
              <li key={d.id} className="border-b border-line">
                <Link href={`/home/documents?file=${d.id}`} className="group flex items-center gap-3 py-3">
                  <FileText className="size-5 shrink-0 text-soft" aria-hidden="true" />
                  <span className="min-w-0 flex-1"><span className="block truncate font-medium group-hover:underline">{d.name}</span><span className="block text-[0.8125rem] text-muted">{d.by}, version {d.version}</span></span>
                  {d.comments > 0 && <span className="text-[0.8125rem] text-muted">{count(d.comments, "comment")}</span>}
                </Link>
              </li>
            ))}
          </ul>
          {documents.length > 5 && <Link href="/home/documents" className={button("quiet", "mt-2 -ml-3")}>See all {documents.length} files</Link>}
        </section>
      </div>
    </>
  );
}
