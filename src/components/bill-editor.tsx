"use client";

import { Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRef, useState, type ReactNode } from "react";
import { saveDraftAction } from "@/app/actions";
import { GST_RATES, hundredths, KIND_LABEL, lineSums, money, readHundredths, totals, type Kind, type Line, type TaxKind } from "@/lib/billing";
import { ActionForm, Submit } from "./forms";
import { button, cx, Field, field } from "./ui";

type Typed = { key: number; name: string; detail: string; sac: string; quantity: string; rate: string; discount: string; gst: string };
type Draft = { id?: string; title: string; lines: Line[]; terms: string | null; validUntil: string | null; dueDays: number | null };

/** Nothing here has to be filled in, except a price before it can go out. Numbers stay as typed, so a half-finished "1." isn't changed under someone's fingers. The server reads them again when saving. */
export function BillEditor({ kind, workspaceId, draft, sac, gst, tax, today, back }: { kind: Kind; workspaceId: string; draft: Draft; sac: string; gst: number; tax: TaxKind; today: string; back: string }) {
  const next = useRef(1);
  const empty = (): Typed => ({ key: next.current++, name: "", detail: "", sac, quantity: "1", rate: "", discount: "", gst: String(gst) });
  const [lines, setLines] = useState<Typed[]>(() => draft.lines.length
    ? draft.lines.map((l) => ({ key: next.current++, name: l.name, detail: l.detail ?? "", sac: l.sac ?? "", quantity: hundredths(l.quantity), rate: hundredths(l.rate), discount: l.discount ? hundredths(l.discount) : "", gst: String(l.gst) }))
    : [empty()]);
  const change = (key: number, over: Partial<Typed>) => setLines((all) => all.map((l) => l.key === key ? { ...l, ...over } : l));
  const read = (l: Typed) => ({ quantity: readHundredths(l.quantity) ?? 0, rate: readHundredths(l.rate) ?? 0, discount: Math.min(readHundredths(l.discount || "0") ?? 0, 10_000), gst: Math.min(readHundredths(l.gst || "0") ?? 0, 10_000) / 100 });
  const sums = totals(lines.map(read), false);
  const abroad = tax === "tax"; // GST rates and codes mean nothing there.
  const word = abroad ? "Tax" : "GST";
  const rates = (now: string) => [...new Set([...GST_RATES.map(String), now])].sort((a, b) => Number(a) - Number(b));
  const quotation = kind === "quotation";

  return (
    <ActionForm action={saveDraftAction}>
      {draft.id && <input type="hidden" name="id" value={draft.id} />}
      <input type="hidden" name="kind" value={kind} /><input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="lines" value={JSON.stringify(lines.map(({ key: _, ...l }) => ({ ...l, discount: l.discount || "0" })))} />
      <div className="grid gap-x-6 gap-y-5 sm:grid-cols-[minmax(0,1fr)_12rem]">
        <Field label="Title" hint="What it’s for, such as “Website design and build”."><input name="title" maxLength={120} defaultValue={draft.title} className={field} /></Field>
        {quotation
          ? <Field label="Valid until" hint="The last day to accept it, or empty for none."><input name="validUntil" type="date" min={today} defaultValue={draft.validUntil ?? ""} className={field} /></Field>
          : <Field label="Days to pay" hint="From the day you send it, or empty for no last day."><input name="dueDays" type="number" min={0} max={180} defaultValue={draft.dueDays ?? ""} className={field} /></Field>}
      </div>

      <h2 className="mt-9 text-lg">What you’re charging for</h2>
      <ol className="mt-2 border-t border-edge">
        {lines.map((l, i) => {
          const n = i + 1;
          return (
            <li key={l.key} className="border-b border-line py-4">
              <fieldset className="grid grid-cols-2 gap-x-3 gap-y-3 md:grid-cols-[repeat(10,minmax(0,1fr))]">
                <legend className="sr-only">Line {n}</legend>
                <Small label="Item" className={cx("col-span-2", abroad ? "md:col-span-10" : "md:col-span-7")}><input maxLength={200} value={l.name} onChange={(e) => change(l.key, { name: e.target.value })} className={field} /></Small>
                {!abroad && <Small label="SAC code (optional)" className="md:col-span-3"><input inputMode="numeric" maxLength={8} value={l.sac} onChange={(e) => change(l.key, { sac: e.target.value.trim() })} className={field} /></Small>}
                <Small label="Quantity" className="md:col-span-2"><input inputMode="decimal" maxLength={10} value={l.quantity} onChange={(e) => change(l.key, { quantity: e.target.value })} className={field} /></Small>
                <Small label="Price each (₹)" className="md:col-span-2"><input inputMode="decimal" maxLength={16} value={l.rate} onChange={(e) => change(l.key, { rate: e.target.value })} className={field} /></Small>
                <Small label="Discount (%)" className="md:col-span-2"><input inputMode="decimal" maxLength={6} value={l.discount} onChange={(e) => change(l.key, { discount: e.target.value })} className={field} /></Small>
                {abroad
                  ? <Small label="Tax (%)" className="md:col-span-2"><input inputMode="decimal" maxLength={6} value={l.gst} onChange={(e) => change(l.key, { gst: e.target.value })} className={field} /></Small>
                  : <Small label="GST" className="md:col-span-2"><select value={l.gst} onChange={(e) => change(l.key, { gst: e.target.value })} className={cx(field, "h-[2.45rem]")}>{rates(l.gst).map((r) => <option key={r} value={r}>{r === "0" ? "No GST" : `${r}%`}</option>)}</select></Small>}
                <div className="flex items-end justify-end gap-1 md:col-span-2">
                  <span className="pb-2 text-right font-medium"><span className="sr-only">Amount before tax: </span>{money(lineSums(read(l)).taxable)}</span>
                  <button type="button" disabled={lines.length === 1} aria-label={`Remove line ${n}`} title="Remove" onClick={() => setLines((all) => all.filter((x) => x.key !== l.key))} className="rounded-full p-2.5 text-soft transition-colors hover:bg-ink/10 hover:text-ink disabled:opacity-40"><Trash2 className="size-4" /></button>
                </div>
                <Small label="Description (optional)" className="col-span-2 md:col-span-10"><textarea rows={l.detail.includes("\n") ? 3 : 1} maxLength={1000} value={l.detail} onChange={(e) => change(l.key, { detail: e.target.value })} className={field} /></Small>
              </fieldset>
            </li>
          );
        })}
      </ol>
      <div className="mt-4 flex flex-wrap items-start justify-between gap-6">
        <button type="button" disabled={lines.length >= 50} onClick={() => setLines((all) => [...all, empty()])} className={button()}><Plus />Add a line</button>
        <dl aria-live="polite" className="w-full space-y-1.5 sm:w-72">
          {sums.off > 0 && <Row label="Discount" value={`−${money(sums.off)}`} />}
          {sums.tax > 0 && <><Row label="Before tax" value={money(sums.taxable)} /><Row label={word} value={money(sums.tax)} /></>}
          <div className="flex justify-between border-t border-ink pt-2 text-lg font-semibold"><dt>Total</dt><dd>{money(sums.total)}</dd></div>
        </dl>
      </div>

      <div className="mt-9 grid gap-x-6 gap-y-5 sm:grid-cols-[minmax(0,1fr)_12rem]">
        <Field label="Terms (optional)" hint={quotation ? "What’s included, how changes work, and so on." : "Shown at the bottom."}><textarea name="terms" rows={4} maxLength={4000} defaultValue={draft.terms ?? ""} className={field} /></Field>
        {quotation && <Field label="Days to pay" hint="For the invoice that is sent once they accept. Empty for no last day."><input name="dueDays" type="number" min={0} max={180} defaultValue={draft.dueDays ?? ""} className={field} /></Field>}
      </div>
      <div className="mt-7 flex flex-wrap items-center gap-2.5 border-t border-line pt-5">
        <Submit busy="Saving">Save and preview</Submit>
        <Link href={back} className={button("quiet")}>Cancel</Link>
        <p className="text-soft">Nothing goes out until you send the {KIND_LABEL[kind].toLowerCase()} from the next page.</p>
      </div>
    </ActionForm>
  );
}

function Small({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return <label className={cx("block min-w-0", className)}><span className="mb-1 block text-[0.8125rem] text-soft">{label}</span>{children}</label>;
}
function Row({ label, value }: { label: string; value: string }) {
  return <div className="flex justify-between"><dt className="text-soft">{label}</dt><dd>{value}</dd></div>;
}
