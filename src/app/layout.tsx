import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "7DOT Teams", template: "%s | 7DOT Teams" },
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { themeColor: "#103a30" };

export default async function RootLayout({ children }: { children: ReactNode }) {
  await connection(); // Every page is made fresh, so its scripts carry the one-time code from src/proxy.ts.
  return <html lang="en"><body>{children}</body></html>;
}
