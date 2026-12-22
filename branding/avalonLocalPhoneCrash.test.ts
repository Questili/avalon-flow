import { expect, it, vi } from "vite-plus/test";

const cache = vi.hoisted(() => ({ previous: null as string | null, blocked: false }));
vi.mock("expo-constants", () => ({ default: { expoConfig: { version: "2.4.1" } } }));
vi.mock("expo-file-system", () => ({
  Paths: { cache: "fixture" },
  File: class {
    writeSync(content: string) {
      if (cache.blocked) throw new Error("cache unavailable");
      cache.previous = content;
    }
    textSync() {
      if (cache.previous === null) throw new Error("no cache file");
      return cache.previous;
    }
  },
}));

import {
  installLocalCrashCapture,
  readLastPhoneCrash,
} from "./assets/apps/mobile/src/features/observability/localCrashDetails";

it("keeps fatal crash details locally and always calls the original handler", () => {
  cache.previous = null;
  cache.blocked = false;
  const prior = vi.fn();
  const setGlobalHandler = vi.fn<(handler: (error: unknown, fatal: boolean) => void) => void>();
  vi.stubGlobal("ErrorUtils", { getGlobalHandler: () => prior, setGlobalHandler });
  try {
    expect(readLastPhoneCrash()).toBeNull();
    installLocalCrashCapture();
    const handler = setGlobalHandler.mock.calls[0]?.[0];
    if (!handler) throw new Error("expected a runtime handler");
    const error = new TypeError("private chat draft");
    error.stack =
      "TypeError: private chat draft\n at privateFunction (address at index.android.bundle:1:12)";
    handler(error, false);
    expect(readLastPhoneCrash()).toBeNull();
    handler(error, true);
    expect(readLastPhoneCrash()).toContain("TypeError\nindex.android.bundle:1:12");
    expect(readLastPhoneCrash()).not.toMatch(/privateFunction|private chat draft/);
    cache.blocked = true;
    handler(error, true);
    expect(prior).toHaveBeenCalledTimes(3);
    expect(prior).toHaveBeenLastCalledWith(error, true);
  } finally {
    vi.unstubAllGlobals();
  }
});
