import { expect, it, vi } from "vite-plus/test";

import { chunkLoadState, handleChunkLoadErrors } from "./chunkReloadGuard";
import {
  createReloadPress,
  holdRouterReload,
  isReloadOwed,
  takeOwedReload,
  waitForChunkReloadProbe,
} from "./chunkReloadGuard.avalon";

function setupPage(href: string | undefined, fetch: typeof globalThis.fetch | undefined) {
  const store = new Map<string, string>();
  const reload = vi.fn();
  const appWindow = Object.assign(new EventTarget(), {
    sessionStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key),
    },
    location: { href, reload },
  });
  const navigator = { onLine: true };
  vi.stubGlobal("window", appWindow);
  vi.stubGlobal("navigator", navigator);
  vi.stubGlobal("fetch", fetch);
  handleChunkLoadErrors();

  return {
    store,
    reload,
    navigator,
    failChunk: () => appWindow.dispatchEvent(new Event("vite:preloadError", { cancelable: true })),
    [Symbol.dispose]() {
      chunkLoadState.reloadScheduled = false;
      vi.unstubAllGlobals();
    },
  };
}

it("keeps the reload available until an online browser can reach the app", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockRejectedValueOnce(new TypeError("No route"));
  using page = setupPage("https://app.example/threads/1", fetch);

  page.navigator.onLine = false;
  page.failChunk();
  expect(fetch).not.toHaveBeenCalled();
  expect(page.reload).not.toHaveBeenCalled();

  page.navigator.onLine = true;
  page.failChunk();
  await waitForChunkReloadProbe();
  expect(page.reload).not.toHaveBeenCalled();
  expect(page.store.size).toBe(0);
  expect(fetch).toHaveBeenCalledTimes(1);

  fetch.mockResolvedValueOnce(new Response(null, { headers: { "content-type": "text/html" } }));
  page.failChunk();
  await waitForChunkReloadProbe();
  expect(page.reload).not.toHaveBeenCalled();
  expect(page.store.size).toBe(0);

  fetch.mockImplementation(
    async () => new Response(null, { headers: { "content-type": "image/png" } }),
  );
  page.failChunk();
  page.failChunk();
  await waitForChunkReloadProbe();
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(fetch).toHaveBeenLastCalledWith(
    new URL("https://app.example/favicon-16x16.png"),
    expect.objectContaining({ cache: "no-store", mode: "same-origin", redirect: "error" }),
  );
  expect(page.reload).toHaveBeenCalledTimes(1);

  page.failChunk();
  await waitForChunkReloadProbe();
  expect(page.reload).toHaveBeenCalledTimes(1);
});

it.each(["missing page URL", "missing fetch"] as const)(
  "reloads at most once, synchronously, with %s",
  (missing) => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    using page = setupPage(
      missing === "missing page URL" ? undefined : "https://app.example/",
      missing === "missing fetch" ? undefined : fetch,
    );

    page.navigator.onLine = false;
    page.failChunk();
    expect(page.reload).not.toHaveBeenCalled();

    // An unavailable probe is not an observed network failure.
    page.navigator.onLine = true;
    expect(page.failChunk()).toBe(false);
    expect(page.reload).toHaveBeenCalledTimes(1);
    expect(page.failChunk()).toBe(true);
    expect(page.reload).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
  },
);

const appAnswers = async () => new Response(null, { headers: { "content-type": "image/png" } });

it("a failed page's first press, double tap included, never reloads without the app; a second does", async () => {
  vi.useFakeTimers();
  try {
    const fetch = vi.fn<typeof globalThis.fetch>().mockRejectedValue(new TypeError("No route"));
    using page = setupPage("https://app.example/files", fetch);
    const press = createReloadPress();
    expect(await press(() => true)).toBe(false);
    expect(await press(() => true)).toBe(false);
    expect(page.reload).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1_000);
    await press(() => true);
    expect(page.reload).toHaveBeenCalledTimes(1);

    // The app on this same computer answers with the network off.
    page.navigator.onLine = false;
    fetch.mockImplementation(appAnswers);
    expect(await createReloadPress()(() => true)).toBe(true);
    expect(page.reload).toHaveBeenCalledTimes(2);
    // Someone who went on to another page keeps what they are doing there.
    await createReloadPress()(() => false);
    expect(page.reload).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});

it("loads a page whose code was lost in a short drop once the app answers, one time", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockRejectedValueOnce(new TypeError("No route"));
  using page = setupPage("https://app.example/", fetch);
  const error = new TypeError("Failed to fetch dynamically imported module: /files.js");
  const lost = () =>
    holdRouterReload(Object.assign(new Event("vite:preloadError"), { payload: error }));

  lost();
  // Any mark stops the router's own reload, which doesn't ask.
  expect(page.store.get(`tanstack_router_reload:${error.message}`)).toBeTruthy();
  expect(await takeOwedReload(error, () => true)).toBe(false);
  expect(page.reload).not.toHaveBeenCalled();

  fetch.mockImplementation(appAnswers);
  expect(isReloadOwed(error)).toBe(true);
  expect(await takeOwedReload(error, () => true)).toBe(true);
  expect(page.reload).toHaveBeenCalledTimes(1);

  lost();
  expect(isReloadOwed(error)).toBe(false);
});
