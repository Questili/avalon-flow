const DISMISS_STORAGE_PREFIX = "avalon:onboarding-dismissed:";

/** Whether this browser was told not to show a first-run card or question again. */
export function isDismissedLocally(key: string): boolean {
  try {
    return window.localStorage.getItem(`${DISMISS_STORAGE_PREFIX}${key}`) === "1";
  } catch {
    return false;
  }
}

export function setDismissedLocally(key: string): void {
  try {
    window.localStorage.setItem(`${DISMISS_STORAGE_PREFIX}${key}`, "1");
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}
