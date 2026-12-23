/** True on the real website, false on someone's own computer. */
export const isHosted = () => process.env.NODE_ENV === "production" && !process.env.APP_URL?.startsWith("http://localhost");

/** Hosts wipe their own disk at every update, so refuse to run rather than lose what people saved. */
export function needsSetting(name: "DATABASE_URL" | "FILES_DIR" | "APP_URL"): void {
  if (isHosted() && !process.env[name]) throw new Error(`Set ${name} before running the website. See "Put it online" in README.md.`);
}
