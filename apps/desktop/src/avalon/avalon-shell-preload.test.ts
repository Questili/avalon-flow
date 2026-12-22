import { expect, it, vi } from "vite-plus/test";

import { AVALON_SHELL_REVEAL_CHANNEL } from "./avalonShellChannels.ts";

vi.mock("electron", () => ({
  contextBridge: { exposeInMainWorld: vi.fn() },
  ipcRenderer: { invoke: vi.fn(async () => undefined), on: vi.fn() },
}));

it("keeps the boolean window marker for older host pages and exposes reveal separately", async () => {
  vi.stubGlobal("location", new URL("https://avalon.ambermill.example/avalon"));
  try {
    const { contextBridge, ipcRenderer } = await import("electron");
    await import("./avalon-shell-preload.ts");
    const exposed = vi.mocked(contextBridge.exposeInMainWorld).mock.calls;
    expect(exposed).toContainEqual(["avalonDesktopWindow", true]);
    const reveal: unknown = exposed.find(([key]) => key === "avalonDesktopReveal")?.[1];
    if (typeof reveal !== "function") throw new Error("Missing reveal bridge");
    await reveal();
    expect(ipcRenderer.invoke).toHaveBeenCalledWith(AVALON_SHELL_REVEAL_CHANNEL);
  } finally {
    vi.unstubAllGlobals();
  }
});
