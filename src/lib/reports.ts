import { dayLabel, type Day } from "./dates";
import { count } from "./labels";

/** One thing someone worked on. Names are copied, so an old report still reads well after the task or file is gone. */
export type WorkItem = { title: string; client: string; workspaceId: string; section: "tasks" | "documents" | "details"; taskId?: string };
/** What the app saw someone do in a day. `also` is everything that isn't a finished or unfinished task, as whole phrases. */
export type Work = { done: WorkItem[]; doing: WorkItem[]; also: WorkItem[] };

export const NO_WORK: Work = { done: [], doing: [], also: [] };
/** Tasks still in progress don't count: they're there on days off too. */
export const didSomething = (work: Work) => work.done.length + work.also.length > 0;

export type PersonReport = {
  id: string; name: string; sentAt: Date | null; note: string | null; stuck: string | null; next: string | null; work: Work;
  /** Their day by the clock, such as "Full day, 8 h 5 min". Empty without a shift. */
  status: string | null;
};
export type TeamReport = {
  day: Day; label: string; people: PersonReport[];
  /** Who wasn't there, as sentences: "On leave: Meera." */
  away: string | null;
};

export const needsHelp = (r: TeamReport) => r.people.filter((p) => p.stuck);
/** A task two people finished together counts once. */
export const finished = (r: TeamReport) => new Set(r.people.flatMap((p) => p.work.done.map((t) => t.taskId ?? `${t.workspaceId} ${t.title}`))).size;
const names = (people: PersonReport[]) => people.map((p) => p.name).join(", ");

/** The whole day in a line or two. */
export function summary(r: TeamReport): string {
  const quiet = r.people.filter((p) => !p.sentAt);
  return [
    `${count(finished(r), "task")} finished.`,
    needsHelp(r).length > 0 && `Stuck: ${names(needsHelp(r))}.`,
    quiet.length > 0 ? `No report from: ${names(quiet)}.` : r.people.length > 1 && "Everyone wrote a report.",
  ].filter(Boolean).join(" ");
}

/** The same as plain text, for an email or a chat. */
export function asText(r: TeamReport): string {
  const people = r.people.map((p) => [
    `${p.name}${p.status ? ` (${p.status})` : ""}`,
    p.note ?? (p.sentAt ? null : "Didn’t write a report."),
    p.stuck && `Stuck: ${p.stuck}`,
    p.work.done.length > 0 && `Finished:\n${p.work.done.map((t) => `- ${t.title} (${t.client})`).join("\n")}`,
    p.work.doing.length > 0 && `In progress: ${p.work.doing.map((t) => t.title).join(", ")}`,
    p.next && `Next: ${p.next}`,
  ].filter(Boolean).join("\n"));
  return [`Daily report, ${dayLabel(r.day)}`, summary(r), ...people, r.away].filter(Boolean).join("\n\n");
}
