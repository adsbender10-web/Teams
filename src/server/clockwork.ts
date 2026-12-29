import "server-only";
import { closeShifts } from "./attendance";
import { makeBackup } from "./backup";
import { remindAboutPayments } from "./billing";
import { queueNews, sendQueued } from "./emails";
import { noteProblem } from "./problems";
import { clearUnfinished } from "./room";

const EVERY = 15_000;
type Job = { what: string; run: () => Promise<unknown>; busy?: boolean; last?: string };
/** Email is separate, so a slow mail server never delays a shift. */
const jobs: Job[] = [
  { what: "check for finished shifts", run: () => closeShifts() },
  { what: "remind clients about payments", run: () => remindAboutPayments() },
  { what: "send emails", run: async () => { await queueNews(); await sendQueued(); } },
  { what: "clear unfinished uploads", run: () => clearUnfinished() },
  { what: "back up the database", run: () => makeBackup() },
];
const store = globalThis as typeof globalThis & { __clockwork?: NodeJS.Timeout; __ticked?: number };

/** Runs each job once, unless its last run is still going. */
export async function tick(): Promise<void> {
  await Promise.all(jobs.map(async (job) => {
    if (job.busy) return;
    job.busy = true;
    try {
      await job.run();
      job.last = "";
    } catch (error) {
      // It tries again in a moment, so say each problem once instead of filling the log.
      if (String(error) !== job.last) {
        console.error(`Couldn’t ${job.what}:`, error);
        await noteProblem(`Couldn’t ${job.what}`, error);
      }
      job.last = String(error);
    }
    job.busy = false;
  }));
}

/** Vercel only runs code while it answers someone, so there open pages and a schedule call `nudge` instead. */
const asleepBetweenVisits = () => Boolean(process.env.VERCEL);

/** What happens while the server runs, whether or not anyone has the app open. */
export function start() {
  clearInterval(store.__clockwork);
  if (!asleepBetweenVisits()) store.__clockwork = setInterval(() => void tick(), EVERY).unref();
}

/** Safe for anyone to call as often as they like: it does only what is due, and not more than every few seconds. */
export async function nudge(): Promise<void> {
  if (!asleepBetweenVisits() || Date.now() - (store.__ticked ?? 0) < EVERY) return;
  store.__ticked = Date.now();
  await tick();
}
