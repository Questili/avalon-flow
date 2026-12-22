/**
 * What this browser and older links still hold from when Avalon was named Kin. Runs before the app
 * does: its first modules already read storage and the address.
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

const { pathname, search, hash } = window.location;
if (/^\/kin(?:\/|$)/.test(pathname))
  window.history.replaceState(
    window.history.state,
    "",
    `${pathname.replace("/kin", "/avalon")}${search}${hash}`,
  );
