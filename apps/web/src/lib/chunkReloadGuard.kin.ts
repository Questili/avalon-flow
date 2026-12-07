let pendingProbe: Promise<void> | undefined;

export const waitForChunkReloadProbe = () => pendingProbe;

export function onReachableChunkLoadFailure(reload: () => void): void {
  async function probeOrigin() {
    try {
      // This app has no service worker; any future one must pass this probe through to the origin.
      const response = await fetch("/favicon-16x16.png", {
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

  window.addEventListener("vite:preloadError", () => {
    if (pendingProbe || navigator.onLine === false) return;
    pendingProbe = probeOrigin().finally(() => {
      pendingProbe = undefined;
    });
  });
}
