// @effect-diagnostics globalDate:off - Fixtures build ISO times relative to a fixed clock.
import { AuthSessionId, KinInviteId, type KinPersonDevice } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  kinActiveDevices,
  kinDeviceJustLinked,
  kinDeviceLinkLeft,
  kinRemoveDeviceCopy,
  kinRemoveDeviceProblem,
} from "./kinDevices.ts";

const now = Date.parse("2026-11-18T10:00:00Z");
const device = (id: string, change: Partial<KinPersonDevice> = {}): KinPersonDevice => ({
  sessionId: AuthSessionId.make(id),
  label: id,
  deviceType: "mobile",
  boundAt: "2026-11-01T09:00:00.000Z",
  expiresAt: "2026-12-01T09:00:00.000Z",
  revokedAt: null,
  ...change,
});

describe("kinActiveDevices", () => {
  it("keeps signed-in devices, this one first, then the most recently used", () => {
    const devices = [
      device("removed", { revokedAt: "2026-11-10T09:00:00.000Z" }),
      device("ran-out", { expiresAt: "2026-11-18T09:59:00.000Z" }),
      device("no-session", { expiresAt: null }),
      device("old", { lastConnectedAt: "2026-11-02T09:00:00.000Z" }),
      device("recent", { lastConnectedAt: "2026-11-17T09:00:00.000Z" }),
      device("this", { current: true, lastConnectedAt: "2026-11-01T09:00:00.000Z" }),
    ];
    expect(kinActiveDevices(devices, now).map((held) => held.label)).toEqual([
      "this",
      "recent",
      "old",
    ]);
  });
});

describe("kinDeviceLinkLeft", () => {
  it.each([
    [10 * 60_000, false, "10 minutes left"],
    // The minute tick trails the clock, so a fresh code never claims more than its lifetime.
    [10 * 60_000 + 30_000, false, "10 minutes left"],
    [61_000, false, "2 minutes left"],
    [30_000, false, "1 minute left"],
    [0, true, null],
  ] as const)("%d ms before expiry", (before, expired, text) => {
    const left = kinDeviceLinkLeft(new Date(now + before).toISOString(), now);
    expect(left.expired).toBe(expired);
    if (!left.expired) expect(left.text).toContain(text);
  });
});

describe("kinDeviceJustLinked", () => {
  const link = KinInviteId.make("link-2");
  it.each([
    [
      "names the device that joined with this link",
      "new",
      [device("old", { linkId: KinInviteId.make("link-1") }), device("new", { linkId: link })],
    ],
    [
      "never another device, however recent",
      null,
      [device("other", { boundAt: "2026-11-18T09:59:00.000Z" })],
    ],
  ] as const)("%s", (_name, label, devices) => {
    expect(kinDeviceJustLinked(devices, link)?.label ?? null).toBe(label);
  });
});

describe("kinRemoveDeviceCopy", () => {
  it("never claims other devices linked from it are signed out too", () => {
    const devices = [
      device("phone"),
      device("tablet", {
        linkedFrom: AuthSessionId.make("phone"),
        expiresAt: "2026-11-10T09:00:00.000Z",
      }),
      device("laptop", { linkedFrom: AuthSessionId.make("tablet") }),
    ];
    const detail = kinRemoveDeviceCopy(devices[0]!, true, devices, now).detail;
    expect(detail).not.toContain("laptop");
    expect(detail).toContain("Your other devices stay signed in.");
  });

  it.each([
    ["no key", undefined, undefined, undefined, null],
    ["none left", 0, 0, 0, null],
    ["one key", 1, undefined, undefined, "This also ends the coding-agent key made on it."],
    ["two keys", 2, 0, 0, "This also ends the coding-agent keys made on it."],
    ["only on child device", 0, 1, 0, null],
    ["here and on child device", 1, 2, 0, "This also ends the coding-agent key made on it."],
    ["only on lapsed child device", 0, 0, 1, null],
    [
      "here and on lapsed child device",
      2,
      undefined,
      1,
      "This also ends the coding-agent keys made on it.",
    ],
  ] as const)(
    "says only the keys made on this device: %s",
    (_name, keysMade, belowMade, lapsedMade, sentence) => {
      const phone = device("phone", keysMade === undefined ? {} : { keysMade });
      const laptop = device("laptop", {
        linkedFrom: phone.sessionId,
        ...(belowMade === undefined ? {} : { keysMade: belowMade }),
      });
      const old = device("old", {
        linkedFrom: phone.sessionId,
        expiresAt: "2026-11-10T09:00:00.000Z",
        ...(lapsedMade === undefined ? {} : { keysMade: lapsedMade }),
      });
      const detail = kinRemoveDeviceCopy(phone, true, [phone, laptop, old], now).detail;
      expect(detail.match(/This also ends .*?\./)?.[0] ?? null).toBe(sentence);
    },
  );
});

describe("kinRemoveDeviceProblem", () => {
  it("does not refer to a parent device rule when refused", () => {
    expect(kinRemoveDeviceProblem(new Error("forbidden"))).not.toContain("device you joined with");
  });
});
