"use client";

import { Printer } from "lucide-react";
import { button } from "./ui";

/** The browser's own print window can also save a PDF. The file is named after the page's title. */
export function PrintButton({ className }: { className?: string }) {
  return <button type="button" onClick={() => window.print()} className={button("plain", className)}><Printer />Print or save as PDF</button>;
}
