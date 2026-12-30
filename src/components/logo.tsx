import { brandName, hasName, PLATFORM, type Brand, type Logo as Picture } from "@/lib/brand";
import { initials } from "@/lib/labels";
import { DOTS } from "./dots";
import { cx } from "./ui";

/** Skylvo's own logo: an S of seven dots, one for each day. The marigold dot is today. */
function Skylvo({ className }: { className?: string }) {
  return (
    <span role="img" aria-label={PLATFORM} className={cx("inline-flex items-center gap-2 text-[1.375rem] leading-none font-semibold tracking-[-0.03em]", className)}>
      <svg viewBox="14 14 70.7 104" className="h-6 w-auto" fill="currentColor" aria-hidden="true">
        {DOTS.map(([cx_, cy], i) => <circle key={i} cx={cx_} cy={cy} r="10.58" className={i === 0 ? "fill-marigold" : undefined} />)}
      </svg>
      <span aria-hidden="true">{PLATFORM}</span>
    </span>
  );
}

/** An agency's uploaded logo, with something behind it that it can be read on, in the light and the dark. */
export function AgencyPicture({ logo, name, className }: { logo: Picture; name: string; className?: string }) {
  return (
    <span className={cx("inline-flex shrink-0 rounded-md p-1.5", logo.light ? "bg-pine" : "bg-white", className)}>
      <img src={logo.src} width={logo.width} height={logo.height} alt={name} className="h-full w-auto max-w-full object-contain" />
    </span>
  );
}

/** At the top of every page: the agency's logo and name, or Skylvo's until there is an agency. */
export function Logo({ brand, className }: { brand: Brand | null; className?: string }) {
  if (!brand) return <Skylvo className={className} />;
  const named = hasName(brand.logo);
  return (
    <span className={cx("inline-flex min-w-0 max-w-full items-center gap-2.5", className)}>
      {brand.logo
        ? <AgencyPicture logo={brand.logo} name={named ? brandName(brand) : ""} className="h-10 max-w-[min(12rem,100%)]" />
        : <span aria-hidden="true" className="inline-flex size-9 shrink-0 items-center justify-center rounded-md bg-pine text-[0.8125rem] font-semibold text-white ring-1 ring-white/15">{initials(brand.name)}</span>}
      {!named && <span className="truncate text-[1.0625rem] font-semibold">{brand.name}</span>}
    </span>
  );
}
