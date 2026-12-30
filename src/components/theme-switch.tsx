"use client";

import { Moon, Sun } from "lucide-react";

/** Light or dark, remembered on this device. The server reads the same cookie, so a page never flashes the wrong one. */
export function ThemeSwitch({ className }: { className: string }) {
  const swap = (event: React.MouseEvent<HTMLButtonElement>) => {
    const root = document.documentElement;
    const next = root.dataset.theme === "dark" ? "light" : "dark";
    const apply = () => {
      root.dataset.theme = next;
      document.cookie = `theme=${next}; path=/; max-age=31536000; samesite=lax`;
      document.querySelector('meta[name="theme-color"]')?.setAttribute("content", next === "light" ? "#e6ece8" : "#080f0c");
    };
    if (!document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) return apply();
    const { left, top, width, height } = event.currentTarget.getBoundingClientRect();
    const [x, y] = [left + width / 2, top + height / 2];
    const far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    void document.startViewTransition(apply).ready.then(() => {
      root.animate({ clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${far}px at ${x}px ${y}px)`] },
        { duration: 550, easing: "cubic-bezier(0.165, 0.84, 0.44, 1)", pseudoElement: "::view-transition-new(root)" });
    }).catch(() => {});
  };
  return (
    <button type="button" onClick={swap} aria-label="Switch between light and dark" title="Light or dark" className={className}>
      <Sun className="hidden size-5 [[data-theme=dark]_&]:block" /><Moon className="hidden size-5 [[data-theme=light]_&]:block" />
    </button>
  );
}
