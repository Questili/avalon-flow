const KEY = "t3code:avalon:signed-out-at";

/** Tells this browser's other tabs that it just signed out here: they share its cookie. */
export function announceAvalonSignOut(): void {
  try {
    window.localStorage.setItem(KEY, String(Date.now()));
  } catch {
    // Storage off: the other tabs find out at their next request to the host.
  }
}

/** Calls `onSignedOut` when another tab of this browser signs out; returns the unsubscribe. */
export function onAvalonSignOutElsewhere(onSignedOut: () => void): () => void {
  // `storage` fires only in the other tabs of this origin, never in the one that wrote.
  const listener = (event: StorageEvent) => {
    if (event.key === KEY && event.newValue !== null) onSignedOut();
  };
  window.addEventListener("storage", listener);
  return () => window.removeEventListener("storage", listener);
}
