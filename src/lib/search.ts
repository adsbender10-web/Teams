/** The words someone typed. Every one of them has to be found, in any order. */
export const wordsIn = (typed: string | undefined): string[] =>
  [...new Set((typed ?? "").slice(0, 100).toLowerCase().split(/\s+/).filter(Boolean))].slice(0, 6);

/** Cuts text into pieces and says which ones match, so they can be marked. */
export function marked(text: string, words: string[]): { text: string; hit: boolean }[] {
  if (!words.length) return [{ text, hit: false }];
  const any = [...words].sort((a, b) => b.length - a.length).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  return text.split(new RegExp(`(${any})`, "gi")).map((part, i) => ({ text: part, hit: i % 2 === 1 })).filter((p) => p.text);
}

const AROUND = 60;
/** The part of a longer text where the first match is, or nothing if it has none. */
export function snippet(text: string | null, words: string[]): string | null {
  if (!text) return null;
  const flat = text.replace(/\s+/g, " ").trim();
  const pieces = marked(flat, words);
  const first = pieces.findIndex((p) => p.hit);
  if (first < 0) return null;
  const at = pieces.slice(0, first).reduce((n, p) => n + p.text.length, 0);
  const space = at > AROUND ? flat.indexOf(" ", at - AROUND) : -1;
  const from = at <= AROUND ? 0 : space >= 0 && space < at ? space + 1 : at - AROUND;
  const to = Math.min(flat.length, from + AROUND * 2.5);
  return `${from ? "…" : ""}${flat.slice(from, to).trim()}${to < flat.length ? "…" : ""}`;
}
