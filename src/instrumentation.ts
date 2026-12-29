import type { Instrumentation } from "next";

/** Runs once when the server starts. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") (await import("./server/clockwork")).start();
}

/** Every page, action or address that failed. Next.js already wrote it to the host's log, which doesn't last. */
export const onRequestError: Instrumentation.onRequestError = async (error, _request, context) => {
  if (process.env.NEXT_RUNTIME === "nodejs") await (await import("./server/problems")).noteProblem(context.routePath, error);
};
