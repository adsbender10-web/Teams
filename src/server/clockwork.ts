import "server-only";
import { closeShifts } from "./attendance";

const EVERY = 15_000;
const store = globalThis as typeof globalThis & { __clockwork?: NodeJS.Timeout };

/** Checks for finished shifts while the server runs, whether or not anyone has the app open. */
export function start() {
  let busy = false;
  let last = "";
  const check = async () => {
    if (busy) return;
    busy = true;
    try {
      await closeShifts();
      last = "";
    } catch (error) {
      // It tries again in a moment, so say each problem once instead of filling the log.
      if (String(error) !== last) console.error("Couldn’t check for finished shifts:", error);
      last = String(error);
    }
    busy = false;
  };
  clearInterval(store.__clockwork);
  store.__clockwork = setInterval(() => void check(), EVERY);
  store.__clockwork.unref();
}
