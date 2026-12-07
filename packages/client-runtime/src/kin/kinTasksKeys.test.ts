// @effect-diagnostics globalDate:off - Fixtures build times relative to a fixed clock.
import { describe, expect, it } from "vite-plus/test";

import { AuthSessionId, KinPersonId, type KinTasksKey } from "@t3tools/contracts";

import {
  KIN_TASKS_KEY_STAND_IN,
  kinTasksKeyGuide,
  kinTasksKeyMade,
  kinTasksKeyMakeBlocked,
  kinTasksKeyRows,
} from "./kinTasksKeys.ts";

const now = new Date("2026-11-15T10:00:00.000Z");
const key = (over: Partial<KinTasksKey> = {}): KinTasksKey => ({
  sessionId: AuthSessionId.make("s-1"),
  personId: KinPersonId.make("meera"),
  label: "Work laptop",
  createdAt: "2026-11-15T09:00:00.000Z",
  expiresAt: "2026-12-15T09:00:00.000Z",
  lastUsedAt: null,
  ...over,
});

const made = (httpBaseUrl: string, device: "browser" | "phone" = "browser", origin?: string) =>
  kinTasksKeyMade({ key: key(), secret: "sekret-123", origin, httpBaseUrl, device });

describe("kinTasksKeyRows", () => {
  it("offers Remove unless the host says this reader may not", () => {
    expect(
      kinTasksKeyRows([key({ canRevoke: false }), key({ canRevoke: true }), key()], now).map(
        (row) => row.canRemove,
      ),
    ).toEqual([false, true, true]);
  });
});

describe("kinTasksKeyMakeBlocked", () => {
  it("turns Make a key off at three, with the reason", () => {
    expect(kinTasksKeyMakeBlocked(2)).toBeNull();
    expect(kinTasksKeyMakeBlocked(3)).toBe(
      "You have 3 keys, the most one person can hold. Remove one to make another.",
    );
  });
});

describe("kinTasksKeyMade", () => {
  it("says when the address works only here, or is the phone's own", () => {
    expect(made("http://127.0.0.1:3773").addressNote).toBe(
      "This address only works on this computer. A coding agent anywhere else needs the address your team reaches Avalon Flow by.",
    );
    expect(made("https://kin.ambermill.example", "phone").addressNote).toBe(
      "This is the address this phone reaches Avalon Flow by. If your coding agent's computer reaches Avalon Flow another way, use that address with the same ending.",
    );
  });

  it("uses the host's public address over this client's own, with no note", () => {
    for (const [base, device] of [
      ["http://127.0.0.1:3773", "browser"],
      ["http://192.168.1.20:3773", "phone"],
    ] as const) {
      const panel = made(base, device, "https://ambermill.relay.example");
      expect(panel.address).toBe("https://ambermill.relay.example/kin/you/mcp");
      expect(panel.addressNote).toBeNull();
      expect(panel.setups[0]?.text).toContain(" https://ambermill.relay.example/kin/you/mcp ");
    }
  });
});

describe("kinTasksKeyGuide", () => {
  it("builds the panel's setup lines with one stand-in where the key goes", () => {
    const guide = kinTasksKeyGuide({
      httpBaseUrl: "https://kin.ambermill.example/",
      device: "browser",
    });
    const panel = kinTasksKeyMade({
      key: key(),
      secret: KIN_TASKS_KEY_STAND_IN,
      httpBaseUrl: "https://kin.ambermill.example/",
      device: "browser",
    });
    expect(KIN_TASKS_KEY_STAND_IN).toBe("YOUR_KEY");
    expect(guide).toEqual({
      address: panel.address,
      addressNote: null,
      setups: panel.setups,
    });
    expect(guide?.setups.map((setup) => setup.text.split("YOUR_KEY").length - 1)).toEqual([
      1, 1, 1, 1,
    ]);
    expect(guide?.setups[0]?.text).toBe(
      'claude mcp add --transport http --scope user avalon-flow https://kin.ambermill.example/kin/you/mcp --header "Authorization: Bearer YOUR_KEY"',
    );
    expect(guide?.setups[1]?.text).toContain('"Authorization" = "Bearer YOUR_KEY"');
  });
});
