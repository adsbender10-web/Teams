export const STAGES = ["planning", "development", "review", "live"] as const;
export type Stage = (typeof STAGES)[number];
export const STAGE_LABEL: Record<Stage, string> = {
  planning: "Planning", development: "In development", review: "In review", live: "Live",
};

/** How a client reads each stage: "Your payments app is in development". */
export const HEADLINE: Record<Stage, string> = { planning: "is being planned", development: "is in development", review: "is ready for you to review", live: "is live" };
/** "Payments app" reads as "payments app" in a sentence, but "CRM" stays as it is. */
export const inSentence = (name: string) => /^[A-Z][a-z]/.test(name) ? name[0]!.toLowerCase() + name.slice(1) : name;

export const STATUSES = ["todo", "doing", "done"] as const;
export type Status = (typeof STATUSES)[number];
export const STATUS_LABEL: Record<Status, string> = { todo: "To do", doing: "In progress", done: "Done" };

export const PRIORITIES = ["low", "normal", "high"] as const;
export type Priority = (typeof PRIORITIES)[number];
export const PRIORITY_LABEL: Record<Priority, string> = { low: "Low", normal: "Normal", high: "High" };

export const SECTIONS = ["tasks", "documents", "details", "vault"] as const;
export type Section = (typeof SECTIONS)[number];
export const SECTION_LABEL: Record<Section, string> = {
  tasks: "Tasks", documents: "Documents", details: "Details", vault: "Vault",
};

/** Each client owns one colour. White text is readable on all of them. */
export const COLOURS = [
  { value: "#2F5FE3", name: "Blue" }, { value: "#8A3FA0", name: "Purple" }, { value: "#0A7D73", name: "Teal" },
  { value: "#CB4257", name: "Red" }, { value: "#5B6B2F", name: "Olive" }, { value: "#A34E16", name: "Rust" },
  { value: "#3E5C76", name: "Slate" }, { value: "#B0307A", name: "Pink" },
] as const;

export const MB = 1024 * 1024;
export const MAX_FILE_BYTES = 25 * MB;
/** Bigger files are sent in parts of this size: Vercel refuses requests over 4.5 MB. */
export const PART_BYTES = 4 * MB;
export const MAX_PARTS = Math.ceil(MAX_FILE_BYTES / PART_BYTES);

/** What the owner can choose for one client. */
export const LIMITS_MB = [100, 250, 500, 750, 1024, 2048, 5120, 10240] as const;
/** What all files of an agency that signed up by itself may take, so one can't use up everyone's space. */
export const NEW_AGENCY_MB = 100;
/** From here on it says "almost full". */
export const NEARLY_FULL = 0.9;

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < MB) return `${Math.round(bytes / 1024)} KB`;
  const [n, unit] = bytes < 1024 * MB ? [bytes / MB, "MB"] : [bytes / MB / 1024, "GB"];
  return `${n < 10 ? n.toFixed(1).replace(".0", "") : Math.round(n)} ${unit}`;
}

export function initials(name: string): string {
  const words = name.trim().split(/\s+/);
  return (words.length > 1 ? words[0]![0]! + words[1]![0]! : name.trim().slice(0, 2)).toUpperCase();
}

export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
