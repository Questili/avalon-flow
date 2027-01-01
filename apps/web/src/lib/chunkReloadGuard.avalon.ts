// The first script loads this file: no workspace package here.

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
export async function appOriginReachable(waitMs?: number): Promise<boolean> {
  const url = probeUrl();
  return url === null || originAnswers(url, waitMs);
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
