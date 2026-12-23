import { describe, expect, it } from "vite-plus/test";

import { isServerNetworkAccessible } from "./ConnectionsSettings.logic";

describe("isServerNetworkAccessible with Avalon public address", () => {
  it("treats a loopback host behind nginx as reachable once it reports a publicUrl", () => {
    expect(
      isServerNetworkAccessible({
        authPolicy: "loopback-browser",
        directEndpoints: undefined,
        publicUrl: "https://h01.example.org",
      }),
    ).toBe(true);
    expect(
      isServerNetworkAccessible({
        authPolicy: "loopback-browser",
        directEndpoints: undefined,
        publicUrl: undefined,
      }),
    ).toBe(false);
  });
});
