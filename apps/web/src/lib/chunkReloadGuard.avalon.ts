// The hashed entry script names the build; deploys of one version share APP_VERSION.
export const pageEntryBuild = () =>
  globalThis.document?.querySelector?.<HTMLScriptElement>('script[type="module"][src]')?.src ??
  import.meta.env.APP_VERSION;

let pendingProbe: Promise<void> | undefined;

export const waitForChunkReloadProbe = () => pendingProbe;

export function reloadWhenChunkOriginReachable(reload: () => boolean): boolean {
  async function probeOrigin(url: URL) {
    try {
      // This app has no service worker; any future one must pass this probe through to the origin.
      const response = await fetch(url, {
        cache: "no-store",
        mode: "same-origin",
        redirect: "error",
        signal: AbortSignal.timeout(1_500),
      });
      const mime = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
      if (response.ok && mime === "image/png") reload();
    } catch {
      // A reachable network is not necessarily a reachable app. Save the retry for another failure.
    }
  }

  if (pendingProbe || globalThis.navigator?.onLine === false) return false;
  // Safari before 18 lacks URL.parse.
  let url: URL;
  try {
    url = new URL("/favicon-16x16.png", window.location.href);
  } catch {
    return reload();
  }
  if (typeof globalThis.fetch !== "function") return reload();
  pendingProbe = probeOrigin(url).finally(() => {
    pendingProbe = undefined;
  });
  return false;
}
