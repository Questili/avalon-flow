import { expect, it, vi } from "vite-plus/test";

import { chunkLoadState, handleChunkLoadErrors } from "./chunkReloadGuard";
import { waitForChunkReloadProbe } from "./chunkReloadGuard.kin";

it("keeps the reload available until an online browser can reach the app", async () => {
  const store = new Map<string, string>();
  const reload = vi.fn();
  const appWindow = Object.assign(new EventTarget(), {
    sessionStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
    },
    location: { reload },
  });
  const navigator = { onLine: false };
  const fetch = vi.fn<typeof globalThis.fetch>().mockRejectedValueOnce(new TypeError("No route"));
  vi.stubGlobal("window", appWindow);
  vi.stubGlobal("navigator", navigator);
  vi.stubGlobal("fetch", fetch);

  try {
    handleChunkLoadErrors();
    const failChunk = () => appWindow.dispatchEvent(new Event("vite:preloadError"));

    failChunk();
    expect(fetch).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();

    navigator.onLine = true;
    failChunk();
    await waitForChunkReloadProbe();
    expect(reload).not.toHaveBeenCalled();
    expect(store.size).toBe(0);
    expect(fetch).toHaveBeenCalledTimes(1);

    fetch.mockImplementation(async (url) => {
      if (url === "/") throw new TypeError("Root redirects to sign-in");
      return new Response(null, { headers: { "content-type": "image/png" } });
    });
    failChunk();
    failChunk();
    await waitForChunkReloadProbe();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenLastCalledWith(
      "/favicon-16x16.png",
      expect.objectContaining({ cache: "no-store", mode: "same-origin", redirect: "error" }),
    );
    expect(reload).toHaveBeenCalledTimes(1);
  } finally {
    chunkLoadState.reloadScheduled = false;
    vi.unstubAllGlobals();
  }
});
