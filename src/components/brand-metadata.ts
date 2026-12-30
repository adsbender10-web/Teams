import type { Metadata } from "next";
import { brandName, tabIcon, type Brand } from "@/lib/brand";

/** The name and picture on the browser tab. A page that shows another brand than the rest of the app gives its own title. */
export function brandMetadata(brand: Brand | null, title?: string): Metadata {
  const name = brandName(brand);
  return {
    title: title ? { absolute: `${title} | ${name}` } : { default: name, template: `%s | ${name}` },
    icons: { icon: tabIcon(brand), apple: "/apple-icon.png" },
  };
}
