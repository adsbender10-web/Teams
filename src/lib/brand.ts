import { initials } from "./labels";

/** The platform's own name. People see it until the app knows which agency they belong to. */
export const PLATFORM = "Skylvo";

/** `light` means a pale logo, made for a dark background. */
export type Logo = { src: string; width: number; height: number; light: boolean };
/** How an agency looks to its own team and clients. Wherever this is null, the platform shows itself. */
export type Brand = { name: string; logo: Logo | null };

export const brandName = (brand: Brand | null) => brand?.name ?? PLATFORM;

/** A wide logo nearly always has the name written in it, so the name isn't repeated next to it. */
export const hasName = (logo: Logo | null) => Boolean(logo && logo.width / logo.height >= 2.2);

/** What the browser makes of any picture before sending it, and what the server accepts. */
export const LOGO_SIZE = { width: 640, height: 240 } as const;
export const MAX_LOGO_BYTES = 200 * 1024;

const xml = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The small picture on the browser tab. A wide logo can't be read at that size, so its first letters stand in for it. */
export function tabIcon(brand: Brand | null): { url: string; type: string } {
  if (!brand) return { url: "/icon.svg", type: "image/svg+xml" };
  if (brand.logo && !brand.logo.light && brand.logo.width / brand.logo.height <= 1.6) return { url: brand.logo.src, type: "image/png" };
  const letters = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7.2" fill="#103A30"/><text x="16" y="21.5" text-anchor="middle" font-family="system-ui,sans-serif" font-weight="600" font-size="15" fill="#fff">${xml(initials(brand.name))}</text></svg>`;
  return { url: `data:image/svg+xml,${encodeURIComponent(letters)}`, type: "image/svg+xml" };
}
