import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { connection } from "next/server";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "7DOT Teams", template: "%s | 7DOT Teams" },
  robots: { index: false, follow: false },
};

const theme = async () => (await cookies()).get("theme")?.value === "dark" ? "dark" : "light"; // Light until someone switches on this device.

export async function generateViewport(): Promise<Viewport> {
  return { themeColor: await theme() === "dark" ? "#080f0c" : "#e6ece8" };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  await connection(); // Every page is made fresh, so its scripts carry the one-time code from src/proxy.ts.
  return <html lang="en" data-theme={await theme()} suppressHydrationWarning><body>{children}</body></html>;
}
