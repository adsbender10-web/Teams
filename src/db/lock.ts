import { readFileSync, rmSync, writeFileSync } from "node:fs";

const running = (pid: number) => {
  try { process.kill(pid, 0); return true; } catch { return false; }
};

/** The built-in database can be damaged if two programs open it at once, so the second one is refused. */
export function lock(file: string): void {
  try {
    writeFileSync(file, String(process.pid), { flag: "wx" });
  } catch {
    const pid = Number(readFileSync(file, "utf8"));
    if (pid !== process.pid && pid && running(pid)) {
      throw new Error(`The local database is already open in another program (process ${pid}). Stop the app first, then try again. If nothing is running, delete ${file}.`);
    }
    writeFileSync(file, String(process.pid));
  }
  process.once("exit", () => rmSync(file, { force: true }));
}
