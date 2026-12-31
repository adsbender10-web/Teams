/** Calendar days are plain "YYYY-MM-DD" text, so they never shift between time zones. */
export type Day = string;

const DAY_MS = 86_400_000;
const utc = (day: Day) => new Date(`${day}T00:00:00Z`);

export function dayIn(timezone: string, at: Date = new Date()): Day {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

export function addDays(day: Day, days: number): Day {
  return new Date(utc(day).getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

export function daysBetween(from: Day, to: Day): number {
  return Math.round((utc(to).getTime() - utc(from).getTime()) / DAY_MS);
}

/** Monday to Sunday of the week the day falls in. */
export function weekOf(day: Day): Day[] {
  const monday = addDays(day, -((utc(day).getUTCDay() + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

const format = (day: Day, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...options }).format(utc(day));

export const weekday = (day: Day, style: "short" | "long" | "narrow" = "short") => format(day, { weekday: style });
export const dayNumber = (day: Day) => format(day, { day: "numeric" });

/** "29 January", with the year only when it is not this year. */
export function longDate(day: Day, today: Day): string {
  const sameYear = day.slice(0, 4) === today.slice(0, 4) || Math.abs(daysBetween(today, day)) < 180;
  return format(day, { day: "numeric", month: "long", ...(sameYear ? {} : { year: "numeric" }) });
}

/** "29 January 2027", for papers that are kept. */
export const fullDate = (day: Day) => format(day, { day: "numeric", month: "long", year: "numeric" });

/** "Today", "Tomorrow", "Yesterday" or "Thu 24 Dec". */
export function shortDate(day: Day, today: Day): string {
  const gap = daysBetween(today, day);
  if (gap === 0) return "Today";
  if (gap === 1) return "Tomorrow";
  if (gap === -1) return "Yesterday";
  return format(day, { weekday: "short", day: "numeric", month: "short" }).replace(",", "");
}

/** The same for the middle of a sentence: "today", "yesterday" or "Thu 24 Dec". */
export const dayWithin = (day: Day, today: Day) => shortDate(day, today).replace(/^[TY](?=oday|omorrow|esterday)/, (c) => c.toLowerCase());

export function weekRange(week: Day[]): string {
  const [first, last] = [week[0]!, week[6]!];
  const sameMonth = first.slice(0, 7) === last.slice(0, 7);
  return `${format(first, sameMonth ? { day: "numeric" } : { day: "numeric", month: "long" })} to ${format(last, { day: "numeric", month: "long" })}`;
}

export function clock(at: Date, timezone: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "numeric", minute: "2-digit" }).format(at);
}

/** "Today, 8:20" for today, otherwise just the day. */
export function moment(at: Date, timezone: string, today: Day): string {
  const label = shortDate(dayIn(timezone, at), today);
  return label === "Today" ? `Today, ${clock(at, timezone)}` : label;
}

/** The same inside a sentence: "today, 8:20", "yesterday" or "Thu 24 Dec". */
export const momentWithin = (at: Date, timezone: string, today: Day) => moment(at, timezone, today).replace(/^(Today|Yesterday)/, (word) => word.toLowerCase());

/** Turns a date and time typed by someone in the agency's time zone into an exact moment. */
export function fromLocal(local: string, timezone: string): Date {
  const guess = new Date(`${local}:00Z`).getTime();
  const offset = (ms: number) => {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-CA", {
        timeZone: timezone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", second: "2-digit",
      }).formatToParts(new Date(ms)).map((p) => [p.type, p.value]),
    );
    return Date.UTC(+parts.year!, +parts.month! - 1, +parts.day!, +parts.hour!, +parts.minute!, +parts.second!) - ms;
  };
  const first = guess - offset(guess);
  return new Date(guess - offset(first));
}

/** The reverse, in the shape a date-and-time field needs. */
export function toLocal(at: Date, timezone: string): string {
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
  return `${dayIn(timezone, at)}T${time}`;
}

/** The first and last day of a month such as "2026-12". */
export const monthDays = (month: string): [Day, Day] => [`${month}-01`, addDays(`${addDays(`${month}-28`, 4).slice(0, 7)}-01`, -1)];
export const addMonths = (month: string, months: number): string => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1 + months, 1)).toISOString().slice(0, 7);
};
/** "December 2026" */
export const monthLabel = (month: string) => format(`${month}-01`, { month: "long", year: "numeric" });
/** "Monday 28 December" */
export const dayLabel = (day: Day) => format(day, { weekday: "long", day: "numeric", month: "long" }).replace(",", "");
