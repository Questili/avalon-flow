import { AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { AvalonTasksKeysIssueResult } from "@t3tools/contracts/avalonTasksKey";
import { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { avalonTasksKeySheetView } from "./avalonTasksKeysSheet";

const madeKey = (origin?: string): AvalonTasksKeysIssueResult => ({
  key: {
    sessionId: AuthSessionId.make("s-key-1"),
    personId: AvalonPersonId.make("p-1"),
    label: "Laptop",
    reach: "spaces",
    createdAt: "2026-12-08T09:00:00.000Z",
    expiresAt: "2027-01-07T09:00:00.000Z",
    lastUsedAt: null,
  },
  secret: "avk_one_time_secret_123",
  path: "/avalon/you/mcp",
  ...(origin === undefined ? {} : { origin }),
});

describe("avalonTasksKeySheetView", () => {
  it("keeps the newly generated secret visible even when no host address is available", () => {
    const view = avalonTasksKeySheetView({
      made: madeKey(),
      httpBaseUrl: null,
      copiedSecret: false,
      busy: false,
    });

    expect(view.panel).toBeNull();
    expect(view.secret).toBe("avk_one_time_secret_123");
    expect(view.reachLabel).toBe("Spaces only");
    expect(view.unsavedSecret).toBe(true);
    expect(view.dismissDisabled).toBe(true);
    expect(view.confirmClose).toBe(true);
  });

  it("uses the host origin for setup snippets even when prepared httpBaseUrl is absent", () => {
    const view = avalonTasksKeySheetView({
      made: madeKey("https://team.example"),
      httpBaseUrl: null,
      copiedSecret: false,
      busy: false,
    });

    expect(view.panel?.address).toBe("https://team.example/avalon/you/mcp");
    expect(view.panel?.secret).toBe("avk_one_time_secret_123");
    expect(view.secret).toBe("avk_one_time_secret_123");
    expect(view.dismissDisabled).toBe(true);
    expect(view.confirmClose).toBe(true);
  });

  it("releases sheet dismissal and Done confirmation once the secret is copied", () => {
    const view = avalonTasksKeySheetView({
      made: madeKey("https://team.example"),
      httpBaseUrl: "http://192.168.1.4:3773",
      copiedSecret: true,
      busy: false,
    });

    expect(view.unsavedSecret).toBe(false);
    expect(view.dismissDisabled).toBe(false);
    expect(view.confirmClose).toBe(false);
  });

  it("allows closing while idle before a key is created, and blocks while creation is in flight", () => {
    expect(
      avalonTasksKeySheetView({
        made: null,
        httpBaseUrl: "http://192.168.1.4:3773",
        copiedSecret: false,
        busy: false,
      }).dismissDisabled,
    ).toBe(false);

    expect(
      avalonTasksKeySheetView({
        made: null,
        httpBaseUrl: "http://192.168.1.4:3773",
        copiedSecret: false,
        busy: true,
      }).dismissDisabled,
    ).toBe(true);
  });
});
