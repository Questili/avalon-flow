export function onReachableChunkLoadFailure(reload: () => void): void {
  let probing = false;

  async function probeOrigin() {
    try {
      // The app's HTML entry is public on the hosted, local and desktop origins.
      const response = await fetch("/", {
        cache: "no-store",
        mode: "same-origin",
        redirect: "error",
        signal: AbortSignal.timeout(1_500),
      });
      if (response.ok && response.headers.get("content-type")?.startsWith("text/html")) reload();
    } catch {
      // A reachable network is not necessarily a reachable app. Save the retry for another failure.
    } finally {
      probing = false;
    }
  }

  window.addEventListener("vite:preloadError", () => {
    if (probing || navigator.onLine === false) return;
    probing = true;
    void probeOrigin();
  });
}
