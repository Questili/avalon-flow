const SIGNED_OUT_KEY = "t3code:avalon:signed-out-at";
const SWITCHED_KEY = "t3code:avalon:switched-at";

function announce(key: string): void {
  try {
    window.localStorage.setItem(key, String(Date.now()));
  } catch {
    // Storage off: the other tabs find out at their next request to the host.
  }
}

function onElsewhere(key: string, heard: () => void): () => void {
  // `storage` fires only in the other tabs of this origin, never in the one that wrote.
  const listener = (event: StorageEvent) => {
    if (event.key === key && event.newValue !== null) heard();
  };
  window.addEventListener("storage", listener);
  return () => window.removeEventListener("storage", listener);
}

/** Tells this browser's other tabs that it just signed out here: they share its cookie. */
export const announceAvalonSignOut = () => announce(SIGNED_OUT_KEY);

/** Calls `onSignedOut` when another tab of this browser signs out; returns the unsubscribe. */
export const onAvalonSignOutElsewhere = (onSignedOut: () => void) =>
  onElsewhere(SIGNED_OUT_KEY, onSignedOut);

/** Tells this browser's other tabs that someone else is signed in here now. */
export const announceAvalonSwitch = () => announce(SWITCHED_KEY);

/** Calls `onSwitched` when another tab switched who uses this browser; returns the unsubscribe. */
export const onAvalonSwitchElsewhere = (onSwitched: () => void) =>
  onElsewhere(SWITCHED_KEY, onSwitched);
