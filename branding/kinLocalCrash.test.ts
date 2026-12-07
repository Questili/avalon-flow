import { expect, it, vi } from "vite-plus/test";

import { rememberWebCrash } from "./assets/apps/web/src/lib/kinLocalCrash";

it("retains only one structural crash record, without error text or paths", () => {
  const records = new Map<string, string>();
  const storage = () => ({
    setItem: (key: string, value: string) => {
      records.set(key, value);
    },
  });
  const error = new TypeError("secret canary");
  error.stack =
    "TypeError: secret canary (/assets/canary-Ah123Ah1.js:2:12)\n    at render (https://private.example/assets/index-Ab123Ab1.js:2:45)";
  rememberWebCrash(error, "2.4.1", storage);
  expect([...records.values()]).toEqual([
    expect.stringContaining("TypeError\nindex-Ab123Ab1.js:2:45"),
  ]);
  expect([...records.values()][0]).not.toMatch(/private\.example|secret canary|canary-Ah123Ah1/);
  rememberWebCrash(new RangeError("quoted document value"), "2.4.1", storage);
  expect(records.size).toBe(1);
  expect([...records.values()][0]).toMatch(/RangeError$/);
  expect([...records.values()][0]).not.toMatch(
    /private\.example|secret canary|quoted document value|canary-Ah123Ah1/,
  );

  const blocked = vi.fn(() => {
    throw new DOMException("blocked", "SecurityError");
  });
  expect(() => rememberWebCrash(error, "2.4.1", blocked)).not.toThrow();
});
