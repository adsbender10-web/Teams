"use client";

import { useSyncExternalStore } from "react";

const never = () => () => {};

/** Tells the server where this person is, so days and shifts start when theirs do. */
export function TimeZone() {
  const zone = useSyncExternalStore(never, () => Intl.DateTimeFormat().resolvedOptions().timeZone, () => "");
  return <input type="hidden" name="timezone" value={zone} />;
}
