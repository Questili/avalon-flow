import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";

import { appOriginReachable } from "../lib/chunkReloadGuard.avalon";

const PRESS_WAIT_MS = 10_000;
/** Long enough to see that it asked, and for the second half of a double tap to be ignored. */
const MIN_BUSY_MS = 600;

/**
 * Reloads once the app answers, and says whether it did answer. `stillWanted` is asked just before
 * the reload: the person may have gone on to something it would lose.
 */
export async function reloadWhenAppAnswers(
  stillWanted: () => boolean,
): Promise<"reloading" | "kept" | "unreachable"> {
  const shownBusy = new Promise<void>((resolve) => {
    scheduleAvalonBounded({ delayMs: MIN_BUSY_MS, maxRuns: 1 }, resolve);
  });
  if (!(await appOriginReachable(PRESS_WAIT_MS))) {
    await shownBusy;
    return "unreachable";
  }
  if (!stillWanted()) return "kept";
  window.location.reload();
  return "reloading";
}

const routerReloadMark = (error: Error) => `tanstack_router_reload:${error.message}`;
const RELOAD_OWED = "owed";

/**
 * The router reloads once for a route whose code didn't arrive, without asking whether the app is
 * there: offline that swaps the whole app for the browser's error page. Any mark in its place
 * makes it throw instead, and the page that opens on the error takes the reload it is owed.
 */
export function holdRouterReload(event: Event) {
  const error = (event as Event & { payload?: unknown }).payload;
  if (!(error instanceof Error)) return;
  try {
    const mark = routerReloadMark(error);
    if (window.sessionStorage.getItem(mark) === null)
      window.sessionStorage.setItem(mark, RELOAD_OWED);
  } catch {
    // The router keeps its mark in the same storage, and without it never reloads.
  }
}

// The root route loads this file, so it listens before any page's code is fetched.
globalThis.window?.addEventListener?.("vite:preloadError", holdRouterReload);

/** Whether the one reload for this missing code is still to come. */
export function isReloadOwed(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  try {
    return window.sessionStorage.getItem(routerReloadMark(error)) === RELOAD_OWED;
  } catch {
    return false;
  }
}

/** Takes the owed reload if the app answers, and says whether it did; otherwise it stays owed. */
export async function takeOwedReload(error: unknown, stillWanted: () => boolean): Promise<boolean> {
  if (!(await appOriginReachable()) || !stillWanted()) return false;
  if (!(error instanceof Error) || !isReloadOwed(error)) return false;
  window.sessionStorage.setItem(routerReloadMark(error), "1");
  window.location.reload();
  return true;
}
