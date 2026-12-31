import { RESULT_LABEL } from "@/lib/shifts";
import { attendanceMonth } from "@/server/attendance";
import { currentViewer } from "@/server/session";

/** Quoted, and never starting like a sum: Excel would run a name such as "=1+1". */
const cell = (value: string | number) => typeof value === "number" ? String(value) : `"${(/^[=+\-@\t\r]/.test(value) ? `'${value}` : value).replace(/"/g, '""')}"`;

export async function GET(request: Request): Promise<Response> {
  const viewer = await currentViewer();
  const month = new URL(request.url).searchParams.get("month") ?? "";
  if (viewer?.role !== "owner" || !/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) return new Response("Not found", { status: 404 });
  const { people, holidays } = await attendanceMonth(viewer, month);
  const rows: (string | number)[][] = [
    ["Person", "Day", "Shift", "Clocked in", "Hours worked", "Minutes late", "Counts as"],
    ...people.flatMap((p) => p.days.map((d) => [p.name, d.day, d.shift, d.times, Math.round(d.minutes / 0.6) / 100, d.late, RESULT_LABEL[d.result]])),
    ...holidays.map((h) => ["Everyone", h.day, "", "", 0, 0, `Holiday: ${h.name}`]),
  ];
  // The mark at the start tells Excel the letters are UTF-8.
  return new Response(`\uFEFF${rows.map((r) => r.map(cell).join(",")).join("\r\n")}\r\n`, {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="attendance-${month}.csv"`, "cache-control": "private, no-store" },
  });
}
