import { afterEach, expect, it, vi } from "vite-plus/test";

import { requireSealedView } from "./replay.ts";

afterEach(() => vi.unstubAllGlobals());

it("refuses view-as before issuing a credential if the running server is not sealed", async () => {
  const request = vi.fn(async () => Response.json({ sealed: false }, { status: 404 }));
  vi.stubGlobal("fetch", request);
  await expect(requireSealedView("http://127.0.0.1:54321")).rejects.toThrow(
    "not a running sealed copy",
  );
  expect(request).toHaveBeenCalledTimes(1);
  await expect(requireSealedView("https://live.example")).rejects.toThrow("own loopback server");
  expect(request).toHaveBeenCalledTimes(1);
});
