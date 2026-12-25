import { mSource as m } from "gt-react-native";
import { describe, expect, it } from "vite-plus/test";

import { avalonSignedOutView, type AvalonSignedOutReason } from "./avalonSignedOutState";

describe("avalonSignedOutView", () => {
  const signedOutStates: ReadonlyArray<AvalonSignedOutReason> = [
    { kind: "ownerSignedOut" },
    { kind: "teammateEnded" },
    { kind: "unpaired", avalonOnly: true },
    { kind: "unauthorized", teammate: false, avalonOnly: true },
    { kind: "unauthorized", teammate: false, avalonOnly: false },
    { kind: "unauthorized", teammate: true, avalonOnly: true },
    { kind: "noHost", teammate: false, avalonOnly: true, unreachable: true },
    { kind: "noHost", teammate: false, avalonOnly: true, unreachable: false },
    { kind: "noHost", teammate: true, avalonOnly: true, unreachable: true },
    { kind: "noHost", teammate: true, avalonOnly: true, unreachable: false },
  ];

  it("routes every Avalon signed-out state to AvalonJoin with a working button and recovery code entry", () => {
    for (const reason of signedOutStates) {
      const view = avalonSignedOutView(reason, m);
      expect(view.primaryRoute).toBe("AvalonJoin");
      expect(view.primaryLabel.trim().length).toBeGreaterThan(0);
      expect(view.recoveryRoute).toBe("AvalonRecover");
      expect(view.recoveryLabel).toBe("Use a recovery code");
    }
  });

  it("never tells a signed-out owner to ask the owner", () => {
    for (const reason of [
      { kind: "ownerSignedOut" },
      { kind: "unauthorized", teammate: false, avalonOnly: true },
      { kind: "unauthorized", teammate: false, avalonOnly: false },
    ] as const) {
      const view = avalonSignedOutView(reason, m);
      expect(view.title).not.toMatch(/ask the owner/i);
      expect(view.detail).not.toMatch(/ask the owner/i);
    }
  });

  it("keeps coding-app non-Avalon-only noHost and unpaired routed to SettingsEnvironments", () => {
    for (const reason of [
      { kind: "noHost", teammate: false, avalonOnly: false, unreachable: false },
      { kind: "unpaired", avalonOnly: false },
    ] as const) {
      const view = avalonSignedOutView(reason, m);
      expect(view.primaryRoute).toBe("SettingsEnvironments");
      expect(view.recoveryRoute).toBeNull();
    }
  });
});
