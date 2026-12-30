import { Download, FileText, FolderArchive, Image as ImageIcon, X } from "lucide-react";
import Link from "next/link";
import { commentOnDocumentAction, deleteDocumentAction, setStorageLimitAction } from "@/app/actions";
import { dayIn, moment } from "@/lib/dates";
import { count, fileSize, MB, NEARLY_FULL } from "@/lib/labels";
import { isPicture } from "@/lib/files";
import type { Viewer } from "@/server/accounts";
import { getDocument, listDocuments } from "@/server/documents";
import { storageOf } from "@/server/room";
import { orNotFound } from "@/server/session";
import { CommentForm } from "./comment-form";
import { ActionForm, Cancel, Confirm, DialogButton, Submit } from "./forms";
import { Avatar, button, cx, Empty, Field, field, Talk } from "./ui";
import { UploadButton } from "./upload";

const iconFor = (name: string) => isPicture(name) ? ImageIcon : /\.(zip|rar|7z)$/i.test(name) ? FolderArchive : FileText;

type Storage = Awaited<ReturnType<typeof storageOf>>;

/** How full it is, in words and as a bar. */
function Used({ used, limit }: { used: number; limit: number }) {
  const full = used >= limit * NEARLY_FULL;
  return (
    <div className="w-56 max-w-full">
      <p className={full ? "font-medium text-alert" : "text-soft"}>{fileSize(used)} of {fileSize(limit)} used</p>
      <div aria-hidden="true" className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-line"><div className={cx("h-full rounded-full", full ? "bg-alert" : "bg-client")} style={{ width: `${used ? Math.max(2, Math.min(100, (used / limit) * 100)) : 0}%` }} /></div>
    </div>
  );
}

function ChangeLimit({ workspaceId, client, storage: { used, limitMb, choices, everyone } }: { workspaceId: string; client: string; storage: Storage }) {
  return (
    <DialogButton trigger="Change limit" title={`Storage for ${client}`} look="quiet">
      <ActionForm action={setStorageLimitAction} className="space-y-5">
        <input type="hidden" name="workspaceId" value={workspaceId} />
        <Field label="Files can take up to" hint={`${client} uses ${fileSize(used)} now, counting older versions. If you go below that, nothing is deleted, but nobody can add files here.`}>
          <select name="limit" defaultValue={limitMb} className={field}>{choices.map((mb) => <option key={mb} value={mb}>{fileSize(mb * MB)}</option>)}</select>
        </Field>
        {everyone && <p className="text-soft">All clients together use {fileSize(everyone.used)}{everyone.limit ? ` of the ${fileSize(everyone.limit)} you can keep` : ""}, archived ones too.</p>}
        <div className="flex justify-end gap-2"><Cancel /><Submit>Save limit</Submit></div>
      </ActionForm>
    </DialogButton>
  );
}

/** The same page for the team and the client. The server decides which names each of them sees. */
export async function Documents({ viewer, workspaceId, client, path, openId, search }: { viewer: Viewer; workspaceId: string; client: string; path: string; openId?: string; search?: string }) {
  const [all, storage, open] = await Promise.all([listDocuments(viewer, workspaceId), storageOf(viewer, workspaceId), openId ? orNotFound(getDocument(viewer, workspaceId, openId)) : null]);
  const today = dayIn(viewer.timezone);
  const when = (at: Date) => moment(at, viewer.timezone, today);
  const wanted = search?.trim().toLowerCase();
  const docs = wanted ? all.filter((d) => d.name.toLowerCase().includes(wanted)) : all;
  const latest = open?.versions[0];
  const { everyone } = storage;

  return (
    <div className={cx("min-h-0 flex-1 xl:relative xl:overflow-y-auto", open && "xl:grid xl:grid-rows-[minmax(0,1fr)] xl:overflow-hidden xl:grid-cols-[minmax(0,1fr)_21rem]")}>
      <div className={cx("px-5 py-5 lg:px-9", open && "xl:relative xl:overflow-y-auto")}>
        <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
          <p className="py-2 text-soft">{all.length ? `${count(all.length, "file")}. ` : ""}{viewer.role === "client" ? `You and ${viewer.orgName} can both add files.` : `${client} and the team can add more.`}</p>
          <div className="flex flex-wrap items-start gap-2">
            {all.length > 0 && <form action={path} role="search"><input type="search" name="search" defaultValue={search} placeholder="Search files" aria-label="Search files" className="h-10 w-44 rounded-full border border-edge bg-page px-4" /></form>}
            <UploadButton workspaceId={workspaceId}>Upload files</UploadButton>
          </div>
        </div>
        <div className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-2">
          <Used used={storage.used} limit={storage.limit} />
          {viewer.role === "owner" && <ChangeLimit workspaceId={workspaceId} client={client} storage={storage} />}
        </div>
        {everyone?.limit && everyone.used >= everyone.limit * NEARLY_FULL && <p className="mb-5 max-w-prose text-alert">All clients together use {fileSize(everyone.used)} of {fileSize(everyone.limit)}. Once that’s full, nobody can add files to any client.</p>}
        {!all.length ? <Empty title="No files yet">Upload briefs, designs or contracts, up to 25 MB each. Newer versions keep the older ones.</Empty>
          : !docs.length ? <Empty title={`No files match “${search}”`}><Link href={path} className="font-medium text-action underline underline-offset-4">Show all files</Link></Empty>
          : (
            <table className="w-full table-fixed">
              <thead><tr className="border-b border-edge text-left text-[0.8125rem] text-soft [&>th]:pb-2 [&>th]:font-normal"><th scope="col" className="pl-2">Name</th><th scope="col" className="hidden w-40 md:table-cell">Added by</th><th scope="col" className="hidden w-26 md:table-cell">Version</th><th scope="col" className="w-28">Changed</th></tr></thead>
              <tbody>
                {docs.map((d) => {
                  const Icon = iconFor(d.name);
                  const active = d.id === open?.id;
                  return (
                    <tr key={d.id} className={cx("relative border-b border-line", active ? "bg-tint" : "hover:bg-panel")}>
                      <td className="py-2.5 pr-4 pl-2">
                        <Link href={`${path}?file=${d.id}`} scroll={false} aria-current={active ? "true" : undefined} className="flex items-center gap-3 after:absolute after:inset-0">
                          <Icon className={cx("size-5 shrink-0", active ? "text-client-ink" : "text-soft")} aria-hidden="true" />
                          <span className="min-w-0"><span className="block truncate font-medium">{d.name}</span><span className="block text-[0.8125rem] text-muted">{fileSize(d.size)}{d.comments > 0 && `, ${count(d.comments, "comment")}`}</span></span>
                        </Link>
                      </td>
                      <td className="hidden md:table-cell"><span className="flex items-center gap-2 text-soft"><Avatar name={d.by === "You" ? viewer.name : d.by} /><span className="truncate">{d.by}</span></span></td>
                      <td className="hidden text-soft md:table-cell">Version {d.version}</td>
                      <td className="text-soft">{when(d.changedAt)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
      </div>
      {open && latest && (
        <aside aria-label="Open file" className="fixed inset-0 z-20 flex flex-col overflow-y-auto bg-panel px-5 py-6 transition-[opacity,translate] duration-400 ease-out xl:relative xl:z-auto xl:mr-2 xl:mb-2 xl:rounded-[1.125rem] xl:px-6 starting:translate-x-6 starting:opacity-0">
          <div className="mb-4 flex items-start justify-between gap-3">
            <h2 className="min-w-0 text-lg leading-snug break-words">{open.name}</h2>
            <Link href={path} scroll={false} aria-label="Close file" className="-mt-1 -mr-2 rounded-full p-2 text-soft transition-colors hover:bg-ink/10"><X className="size-5" /></Link>
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element -- private file, must not go through the public image optimiser */}
          {isPicture(open.name) && <img src={`/files/${latest.id}?view=1`} alt={`Preview of ${open.name}`} className="mb-4 max-h-64 w-full rounded-lg border border-line bg-white object-contain" />}
          <div className="flex flex-wrap gap-2">
            <a href={`/files/${latest.id}`} download className={button("primary")}><Download />Download</a>
            <UploadButton workspaceId={workspaceId} documentId={open.id} look="plain">Add new version</UploadButton>
          </div>
          <h3 className="mt-6 mb-2">Versions</h3>
          <ul className="space-y-1">
            {open.versions.map((v, i) => (
              <li key={v.id} className="flex items-center gap-2.5">
                <span aria-hidden="true" className={cx("size-2 rounded-full", i === 0 ? "bg-client" : "border border-muted")} />
                <span className="min-w-0 flex-1"><span className="font-medium">Version {v.number}</span> <span className="ml-1 text-[0.8125rem] text-muted">{v.by}, {when(v.createdAt).replace("Today", "today")}</span></span>
                <a href={`/files/${v.id}`} download aria-label={`Download version ${v.number}`} className="rounded-full p-1.5 text-soft transition-colors hover:bg-ink/10"><Download className="size-4" /></a>
              </li>
            ))}
          </ul>
          {open.canDelete && <div className="-ml-3"><Confirm trigger="Delete file" title="Delete this file?" message={`“${open.name}”, all its versions and its comments will be gone for good, for everyone. Its name stays in the activity history.`} confirm="Delete file" action={deleteDocumentAction} values={{ documentId: open.id, workspaceId }} /></div>}
          <div className="mt-4 border-t border-edge pt-4">
            <Talk items={open.talk.map((c) => ({ ...c, when: when(c.createdAt).replace("Today, ", "") }))} />
          </div>
          <CommentForm key={open.id} id={open.id} action={commentOnDocumentAction} label={viewer.role === "client" ? `Comment for ${viewer.orgName}` : `Comment, ${client} can see it`} />
        </aside>
      )}
    </div>
  );
}
