import { renderSVG } from "uqr";
import { amount, countryName, countryOf, hundredths, inWords, KIND_LABEL, lineSums, money, placeName, stateTax, taxNumberLabel, upiLink, type Buyer, type Seller } from "@/lib/billing";
import { fullDate } from "@/lib/dates";
import type { BillPage } from "@/server/billing";
import { SevenDotLogo } from "./agency-logo";
import { AgencyPicture } from "./logo";
import { cx } from "./ui";

const Missing = ({ children }: { children: string }) => <span className="text-muted italic">{children}</span>;

/** The state for someone in India without a GSTIN, which starts with it. Elsewhere the region and country. India itself is only named when the other one is abroad. */
function whereabouts(who: Seller | Buyer, other: Seller | Buyer): string | null {
  const country = countryOf(who);
  if (!country) return null;
  if (country !== "IN") return [who.state, countryName(country)].filter(Boolean).join(", ");
  return [!who.gstin && who.state && `State: ${placeName(who.state)}`, ![null, "IN"].includes(countryOf(other)) && "India"].filter(Boolean).join(", ") || null;
}
const Contact = ({ who, other }: { who: Seller | Buyer; other: Seller | Buyer }) => {
  const place = whereabouts(who, other);
  return (
    <>
      {who.address && <p className="mt-1 break-words whitespace-pre-line text-soft">{who.address}</p>}
      {place && <p className="mt-1 break-words text-soft">{place}</p>}
      {who.gstin && <p className="mt-1 break-words">{taxNumberLabel(countryOf(who))} {who.gstin}</p>}
    </>
  );
};

/**
 * The quotation or invoice itself, laid out for the screen, a phone and an A4 page. With everything filled in it carries what GST rule 46 asks for.
 * Whatever isn't filled in is left out, without a gap or an empty label.
 */
export function BillPaper({ page }: { page: BillPage }) {
  const { bill: b, seller, buyer, tax, sums, balance } = page;
  const invoice = b.kind === "invoice";
  const registered = countryOf(seller) === "IN" && Boolean(seller.gstin);
  const taxed = registered || b.lines.some((l) => l.gst > 0);
  const word = tax === "tax" ? "Tax" : "GST";
  const last = b.endsOn ?? b.validUntil;
  const goesTo = countryOf(buyer);
  const discounts = b.lines.some((l) => l.discount > 0);
  const payable = invoice && b.status === "sent" && balance > 0;
  const facts: [string, string][] = [
    ...(b.issuedOn ? [["Date", fullDate(b.issuedOn)] as [string, string]] : []),
    ...(!invoice ? (last ? [["Valid until", fullDate(last)] as [string, string]] : [])
      : b.endsOn ? [["Pay by", fullDate(b.endsOn)] as [string, string]]
      : b.status === "draft" && b.dueDays !== null ? [["Pay by", b.dueDays ? `${b.dueDays} days after it’s sent` : "The day it’s sent"] as [string, string]] : []),
    ...(taxed && tax !== "tax" && goesTo && (goesTo !== "IN" || buyer.state) ? [["Place of supply", goesTo === "IN" ? placeName(buyer.state!) : countryName(goesTo)] as [string, string]] : []),
    ...(invoice && registered ? [["Tax payable on reverse charge", "No"] as [string, string]] : []),
  ];
  const off = b.status === "cancelled";
  return (
    <article className="paper relative rounded-lg px-5 py-7 sm:px-10 sm:py-10 print:p-0 print:text-[0.8125rem]">
      <header className="flex flex-wrap items-start justify-between gap-x-10 gap-y-5">
        <div className="max-w-xs min-w-0">
          {page.logo && <AgencyPicture logo={page.logo} name="" className={cx("mb-4 h-14 max-w-[min(13rem,100%)]", !page.logo.light && "p-0!")} />}
          {page.sevenDot && <SevenDotLogo className="mb-4 h-14 w-auto" />}
          <p className="text-xl leading-tight font-semibold break-words">{seller.name}</p>
          <Contact who={seller} other={buyer} />
          {(seller.email || seller.phone) && <p className="break-words text-soft">{[seller.email, seller.phone].filter(Boolean).join(", ")}</p>}
        </div>
        <div className="sm:text-right">
          <h2 className="text-[1.625rem] leading-tight">{invoice && registered ? "Tax invoice" : KIND_LABEL[b.kind]}</h2>
          <p className="mt-1 text-lg font-medium">{b.number ?? <Missing>Gets its number when sent</Missing>}</p>
          {off && <p className="mt-1 font-semibold text-alert">{invoice ? "Cancelled" : "Withdrawn"}</p>}
        </div>
      </header>

      <div className="mt-8 grid gap-x-10 gap-y-6 border-t-2 border-ink pt-5 sm:grid-cols-2">
        <div>
          <h3 className="text-[0.8125rem] font-normal text-muted">{invoice ? "Billed to" : "Prepared for"}</h3>
          <p className="mt-0.5 font-semibold break-words">{buyer.name}</p>
          <Contact who={buyer} other={seller} />
        </div>
        <dl className="grid content-start gap-1.5">
          {facts.map(([label, value]) => <div key={label} className="flex justify-between gap-6"><dt className="text-muted">{label}</dt><dd className="text-right">{value}</dd></div>)}
        </dl>
      </div>

      <h3 className="mt-8 text-lg break-words">{b.title}</h3>
      <table className="mt-2 block w-full sm:table">
        <thead className="hidden sm:table-header-group">
          <tr className="border-b border-edge text-right text-[0.8125rem] whitespace-nowrap text-muted *:py-2 *:pl-4 *:font-normal">
            <th scope="col" className="pl-0! text-left">Item</th><th scope="col">Quantity</th><th scope="col">Price</th>{discounts && <th scope="col">Discount</th>}{taxed && <th scope="col">{word}</th>}<th scope="col">Amount (₹)</th>
          </tr>
        </thead>
        <tbody className="block sm:table-row-group">
          {b.lines.map((l, i) => {
            const { taxable } = lineSums(l);
            return (
              <tr key={i} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 border-b border-line py-3 align-top sm:table-row sm:text-right sm:*:py-3 sm:*:pl-4 print:break-inside-avoid">
                <td className="text-left sm:pl-0!">
                  <span className="block font-medium break-words">{l.name}</span>
                  {l.detail && <span className="mt-0.5 block break-words whitespace-pre-line text-soft">{l.detail}</span>}
                  <span className={cx("mt-0.5 block text-[0.8125rem] text-muted", !l.sac && "sm:hidden")}>{l.sac && `SAC ${l.sac}`}<span className="sm:hidden">{l.sac && ", "}{hundredths(l.quantity)} × {money(l.rate)}{l.discount > 0 && `, ${hundredths(l.discount)}% off`}{taxed && `, ${l.gst}% ${word}`}</span></span>
                </td>
                <td className="hidden sm:table-cell">{hundredths(l.quantity)}</td><td className="hidden sm:table-cell">{amount(l.rate)}</td>
                {discounts && <td className="hidden sm:table-cell">{l.discount ? `${hundredths(l.discount)}%` : ""}</td>}
                {taxed && <td className="hidden sm:table-cell">{l.gst}%</td>}<td className="text-right">{amount(taxable)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <div className="mt-5 flex flex-wrap items-start justify-between gap-x-10 gap-y-6 print:break-inside-avoid">
        <p className="max-w-xs flex-1 basis-52 text-soft"><span className="block text-[0.8125rem] text-muted">Total in words</span>{inWords(sums.total)}</p>
        <dl className="w-full space-y-1.5 sm:w-80">
          {sums.off > 0 && <><Sum label="Before discount" value={sums.gross} /><Sum label="Discount" value={-sums.off} /></>}
          {taxed && <Sum label="Before tax" value={sums.taxable} />}
          {sums.rows.filter((r) => r.gst > 0).flatMap((r) => {
            const on = sums.rows.length > 1 ? ` on ${amount(r.taxable)}` : "";
            return tax === "split"
              ? [<Sum key={`c${r.gst}`} label={`CGST ${r.gst / 2}%${on}`} value={r.cgst} />, <Sum key={`s${r.gst}`} label={`${stateTax(buyer.state ?? "")} ${r.gst / 2}%${on}`} value={r.sgst} />]
              : [<Sum key={r.gst} label={`${tax === "igst" ? "IGST" : word} ${r.gst}%${on}`} value={r.igst} />];
          })}
          {sums.roundOff !== 0 && <Sum label="Rounded to the nearest rupee" value={sums.roundOff} />}
          <div className="flex justify-between gap-6 border-t border-ink pt-2 text-lg font-semibold"><dt>Total</dt><dd>{money(sums.total)}</dd></div>
          {invoice && page.paid > 0 && <><Sum label="Paid so far" value={-page.paid} /><div className={cx("flex justify-between gap-6 font-semibold", balance === 0 && "text-action")}><dt>{balance ? "Still to pay" : "Paid in full"}</dt><dd>{balance ? money(balance) : ""}</dd></div></>}
        </dl>
      </div>

      <div className="mt-9 flex flex-wrap items-end justify-between gap-x-10 gap-y-7 print:break-inside-avoid">
        {invoice && !off && (seller.bank || seller.upiId) && (
          <section className="flex flex-wrap items-start gap-5">
            {payable && seller.upiId && <UpiCode to={{ upiId: seller.upiId, name: seller.name }} amount={balance} note={b.number!} />}
            <div>
              <h3 className="text-base">How to pay</h3>
              <dl className="mt-1.5 space-y-0.5">
                {seller.upiId && <Way label="UPI" value={seller.upiId} />}
                {seller.bank && <>{seller.bank.account && <Way label="Account" value={seller.bank.account} />}{seller.bank.ifsc && <Way label={tax === "tax" ? "SWIFT" : "IFSC"} value={seller.bank.ifsc} />}{seller.bank.holder && <Way label="Name" value={seller.bank.holder} />}{seller.bank.name && <Way label="Bank" value={seller.bank.name} />}</>}
              </dl>
            </div>
          </section>
        )}
        <div className="ml-auto text-right">
          <p className="text-soft">For {seller.name}</p>
          <p className="mt-10 border-t border-edge pt-1.5">{seller.signatory ?? "Authorised signatory"}{seller.signatory && <span className="block text-[0.8125rem] text-muted">Authorised signatory</span>}</p>
        </div>
      </div>
      {b.terms && <section className="mt-9 border-t border-line pt-5"><h3 className="text-base">Terms</h3><p className="mt-1 break-words whitespace-pre-line text-soft">{b.terms}</p></section>}
    </article>
  );
}

function Sum({ label, value }: { label: string; value: number }) {
  return <div className="flex justify-between gap-6"><dt className="text-soft">{label}</dt><dd>{value < 0 ? `−${amount(-value)}` : amount(value)}</dd></div>;
}
function Way({ label, value }: { label: string; value: string }) {
  return <div className="flex gap-3"><dt className="w-16 shrink-0 text-muted">{label}</dt><dd className="break-all">{value}</dd></div>;
}

/** Scanning it opens the payer's UPI app with the amount and invoice number filled in. */
function UpiCode({ to, amount: paise, note }: { to: { upiId: string; name: string }; amount: number; note: string }) {
  const svg = renderSVG(upiLink(to, paise, note), { ecc: "M", border: 2 });
  return (
    <figure className="w-36">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`data:image/svg+xml;utf8,${encodeURIComponent(svg)}`} alt={`QR code to pay ${money(paise)} by UPI`} className="block w-full border border-edge" />
      <figcaption className="mt-1.5 text-[0.8125rem] text-muted">Scan with any UPI app to pay {money(paise)}</figcaption>
    </figure>
  );
}
