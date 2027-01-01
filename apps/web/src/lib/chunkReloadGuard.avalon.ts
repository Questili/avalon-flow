import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";

// The hashed entry script names the build; deploys of one version share APP_VERSION.
export const pageEntryBuild = () =>
  globalThis.document?.querySelector?.<HTMLScriptElement>('script[type="module"][src]')?.src ??
  import.meta.env.APP_VERSION;

let pendingProbe: Promise<void> | undefined;

export const waitForChunkReloadProbe = () => pendingProbe;

/** The small file a reachable app answers with; null where it can't be asked for. */
function probeUrl(): URL | null {
  if (typeof globalThis.fetch !== "function") return null;
  // Safari before 18 lacks URL.parse.
  try {
    return new URL("/favicon-16x16.png", window.location.href);
  } catch {
    return null;
  }
}

async function originAnswers(url: URL, waitMs = 1_500): Promise<boolean> {
  try {
    // This app has no service worker; any future one must pass this probe through to the origin.
    const response = await fetch(url, {
      cache: "no-store",
      mode: "same-origin",
      redirect: "error",
      signal: AbortSignal.timeout(waitMs),
    });
    const mime = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
    return response.ok && mime === "image/png";
  } catch {
    // A reachable network is not necessarily a reachable app.
    return false;
  }
}

/**
 * Whether the app would load now: a reload without it leaves the browser's own error page. The
 * browser's "offline" isn't asked: an app on this same computer answers without a network.
 */
async function appOriginReachable(waitMs?: number): Promise<boolean> {
  const url = probeUrl();
  return url === null || originAnswers(url, waitMs);
}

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

export function reloadWhenChunkOriginReachable(reload: () => boolean): boolean {
  if (pendingProbe || globalThis.navigator?.onLine === false) return false;
  const url = probeUrl();
  if (url === null) return reload();
  pendingProbe = originAnswers(url)
    .then((answers) => {
      // Unanswered, the one retry is kept for another failure.
      if (answers) reload();
    })
    .finally(() => {
      pendingProbe = undefined;
    });
  return false;
}

const routerReloadMark = (error: Error) => `tanstack_router_reload:${error.message}`;
const OWED = "owed";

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
    if (window.sessionStorage.getItem(mark) === null) window.sessionStorage.setItem(mark, OWED);
  } catch {
    // The router keeps its mark in the same storage, and without it never reloads.
  }
}

globalThis.window?.addEventListener?.("vite:preloadError", holdRouterReload);

/** Whether the one reload for this missing code is still to come. */
export function isReloadOwed(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  try {
    return window.sessionStorage.getItem(routerReloadMark(error)) === OWED;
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
