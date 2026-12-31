import { addDays, fromLocal, weekday, weekOf, type Day } from "./dates";

export type Shift = { startsAt: string; endsAt: string; days: number[]; fullMinutes: number };
export const RESULTS = ["full", "half", "short", "absent", "leave"] as const;
export type DayResult = (typeof RESULTS)[number];
export const RESULT_LABEL: Record<DayResult, string> = {
  full: "Full day", half: "Half day", short: "Under half a day", absent: "Absent", leave: "On leave",
};

type State = DayResult | "on" | "out" | "due" | "off";
export const stateLabel = (c: { state: State; missing: boolean; holiday: string | null }) =>
  c.state === "on" ? "Working now" : c.state === "out" ? "Clocked out for now" : c.state === "due" ? (c.missing ? "Not in yet" : "Not started") : c.state === "off" ? c.holiday ?? "No shift" : RESULT_LABEL[c.state];

/** People can clock in a little before their shift, and aren't called late for the first few minutes of it. */
export const EARLY_MINUTES = 30;
export const LATE_MINUTES = 10;

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
export const shiftMinutes = (s: Pick<Shift, "startsAt" | "endsAt">) => (minutesOf(s.endsAt) - minutesOf(s.startsAt) + 1440) % 1440;

/** The exact start and end on a given day, or nothing if it isn't a working day. */
export function shiftOn(shift: Shift, day: Day, timezone: string): { start: Date; end: Date } | null {
  if (!shift.days.includes(weekOf(day).indexOf(day) + 1)) return null;
  const overnight = shift.endsAt <= shift.startsAt;
  return { start: fromLocal(`${day}T${shift.startsAt}`, timezone), end: fromLocal(`${overnight ? addDays(day, 1) : day}T${shift.endsAt}`, timezone) };
}

export function resultFor(minutes: number, fullMinutes: number): DayResult {
  if (minutes <= 0) return "absent";
  return minutes >= fullMinutes ? "full" : minutes >= fullMinutes / 2 ? "half" : "short";
}

/** "8 h 5 min" */
export function duration(minutes: number): string {
  const [h, m] = [Math.floor(minutes / 60), Math.round(minutes % 60)];
  return h && m ? `${h} h ${m} min` : h ? `${h} h` : `${m} min`;
}

/** "Mon to Sat", or "Mon, Wed and Fri". */
export function daysLabel(days: number[]): string {
  const monday = "2024-01-01";
  const names = [...days].sort().map((d) => weekday(addDays(monday, d - 1)));
  if (names.length === 7) return "every day";
  if (names.length > 2 && days.length === Math.max(...days) - Math.min(...days) + 1) return `${names[0]} to ${names.at(-1)}`;
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]!;
}
/** "9:30", the way times are shown everywhere else. */
export const shortTime = (time: string) => time.replace(/^0/, "");
export const shiftLabel = (s: Pick<Shift, "startsAt" | "endsAt">) => `${shortTime(s.startsAt)} to ${shortTime(s.endsAt)}`;
