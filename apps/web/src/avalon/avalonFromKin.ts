/**
 * What this browser kept while Avalon was named Kin, moved once to today's names. Runs before the
 * app does: its first modules already read storage.
 */
const OLD = "t3code:kin:";

for (const kind of ["localStorage", "sessionStorage"] as const) {
  try {
    const storage = window[kind];
    for (const key of Object.keys(storage)) {
      if (!key.startsWith(OLD)) continue;
      const now = key.replace(OLD, "t3code:avalon:");
      const value = storage.getItem(key);
      if (value !== null && storage.getItem(now) === null) storage.setItem(now, value);
      storage.removeItem(key);
    }
  } catch {
    // Storage off or full: the app starts as it would in a new browser.
  }
}
