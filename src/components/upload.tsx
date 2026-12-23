"use client";

import { Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { count, MAX_FILE_BYTES } from "@/lib/labels";
import { button, type Look } from "./ui";

/** Sends files one at a time, so one that fails never stops the rest. */
export function UploadButton({ workspaceId, documentId, look = "primary", children }: { workspaceId: string; documentId?: string; look?: Look; children: string }) {
  const input = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const [progress, setProgress] = useState("");
  const [errors, setErrors] = useState<string[]>([]);

  async function send(files: File[]) {
    const failed: string[] = [];
    setErrors([]);
    for (const [i, file] of files.entries()) {
      setProgress(files.length > 1 ? `Uploading ${i + 1} of ${files.length}` : "Uploading");
      const problem = await sendOne(file);
      if (problem) failed.push(`${file.name}: ${problem}`);
    }
    setProgress("");
    setErrors(failed);
    router.refresh();
  }

  async function sendOne(file: File): Promise<string | null> {
    if (file.size > MAX_FILE_BYTES) return "files can be up to 25 MB.";
    const query = new URLSearchParams({ workspace: workspaceId, ...(documentId ? { document: documentId } : {}) });
    try {
      const response = await fetch(`/api/documents?${query}`, { method: "POST", body: file, headers: { "content-type": "application/octet-stream", "x-file-name": encodeURIComponent(file.name) } });
      return response.ok ? null : ((await response.json().catch(() => null)) as { error?: string } | null)?.error ?? "it didn’t upload. Try again.";
    } catch {
      return "it didn’t upload. Check your connection, then try again.";
    }
  }

  return (
    <div>
      <input ref={input} type="file" multiple={!documentId} hidden onChange={(event) => { const files = [...(event.target.files ?? [])]; event.target.value = ""; if (files.length) void send(files); }} />
      <button type="button" disabled={Boolean(progress)} onClick={() => input.current?.click()} className={button(look)}><Upload /><span aria-live="polite">{progress || children}</span></button>
      {errors.length > 0 && <div role="alert" className="mt-2 max-w-sm text-alert"><p>{count(errors.length, "file")} didn’t upload.</p>{errors.map((e) => <p key={e} className="break-words">{e}</p>)}</div>}
    </div>
  );
}
