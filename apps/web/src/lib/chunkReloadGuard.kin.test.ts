import { expect, it, vi } from "vite-plus/test";

import { reloadOnceForChunkLoadError } from "./chunkReloadGuard";

it("keeps the page while offline and still reloads once the device is back", () => {
  const store = new Map<string, string>();
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
  } as Storage;
  const reload = vi.fn();

  expect(reloadOnceForChunkLoadError(() => storage, reload, "1.0.0", false)).toBe(false);
  expect(reload).not.toHaveBeenCalled();
  expect(store.size).toBe(0);

  expect(reloadOnceForChunkLoadError(() => storage, reload, "1.0.0", true)).toBe(true);
  expect(reload).toHaveBeenCalledTimes(1);
});
