// oxlint-disable effecttsgo/global-date -- Fixtures build ISO times relative to a fixed clock.
import {
  AuthAccessWriteScope,
  AuthSessionId,
  AuthStandardClientScopes,
  KinInviteId,
  type KinPersonDevice,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  kinActiveDevices,
  kinDeviceJustLinked,
  kinDeviceLine,
  kinDeviceLinkLeft,
  kinLinkLifetimeMinutes,
  kinOwnerDeviceJustPaired,
  kinOwnerMayLink,
  kinOwnerPairLink,
  kinOwnerSignOutDetail,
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

  it("caps the owner's pairing link at its own lifetime, read from when it was made", () => {
    const expiresAt = new Date(now + 5 * 60_000).toISOString();
    const lifetime = kinLinkLifetimeMinutes(expiresAt, now);
    expect(lifetime).toBe(5);
    // The minute tick trails by up to a minute: the fresh link still reads 5, never 6.
    const fresh = kinDeviceLinkLeft(expiresAt, now - 45_000, lifetime);
    expect(fresh.expired === false && fresh.text).toContain("(5 minutes left)");
    expect(kinDeviceLinkLeft(expiresAt, now + 5 * 60_000, lifetime).expired).toBe(true);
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

describe("kinDeviceLine", () => {
  it("shows when the device signs out if unused, adding the year when it crosses into next year", () => {
    const sameYear = kinDeviceLine(
      device("phone", {
        boundAt: "2026-11-01T09:00:00.000Z",
        lastConnectedAt: "2026-11-18T09:30:00.000Z",
        expiresAt: "2026-12-18T09:30:00.000Z",
      }),
      new Date(now),
    );
    expect(sameYear).toContain("Last connected");
    expect(sameYear).toMatch(/Signs out (18 Dec|Dec 18) if unused/);
    expect(sameYear).not.toContain("2026");

    const nextYear = kinDeviceLine(
      device("laptop", {
        boundAt: "2026-12-15T09:00:00.000Z",
        expiresAt: "2027-01-14T09:00:00.000Z",
      }),
      new Date("2026-12-16T10:00:00Z"),
    );
    expect(nextYear).toMatch(/Signs out .*2027 if unused/);

    const noExpiry = kinDeviceLine(device("gone", { expiresAt: null }), new Date(now));
    expect(noExpiry).not.toContain("Signs out");
  });
});

describe("kinRemoveDeviceCopy", () => {
  it("never claims other devices linked from it are signed out too", () => {
    const phone = device("phone");
    const detail = kinRemoveDeviceCopy(phone, true).detail;
    expect(detail).not.toContain("laptop");
    expect(detail).toContain("Your other devices stay signed in.");
  });

  it.each([
    ["no key", undefined, null],
    ["none left", 0, null],
    ["one key", 1, "This also ends the coding-agent key made on it."],
    ["two keys", 2, "This also ends the coding-agent keys made on it."],
  ] as const)("says only the keys made on this device: %s", (_name, keysMade, sentence) => {
    const phone = device("phone", keysMade === undefined ? {} : { keysMade });
    const detail = kinRemoveDeviceCopy(phone, true).detail;
    expect(detail.match(/This also ends .*?\./)?.[0] ?? null).toBe(sentence);
  });

  it.each([
    ["no count", undefined, null],
    ["none open", 0, null],
    ["one open", 1, "1 join link it made that nobody has used will stop working."],
    ["two open", 2, "2 join links it made that nobody has used will stop working."],
  ] as const)(
    "says the join links it sent that nobody used: %s",
    (_name, invitesMade, sentence) => {
      const phone = device("phone", invitesMade === undefined ? {} : { invitesMade });
      const detail = kinRemoveDeviceCopy(phone, true).detail;
      expect(detail.match(/\d+ join links? .*?\./)?.[0] ?? null).toBe(sentence);
    },
  );
});

describe("kinRemoveDeviceProblem", () => {
  it("does not refer to a parent device rule when refused", () => {
    expect(kinRemoveDeviceProblem(new Error("forbidden"))).not.toContain("device you joined with");
  });
});

describe("kinOwnerSignOutDetail", () => {
  const here = device("this", { current: true });
  const unused = { usedAt: null };
  it("says the other devices stay signed in while one is", () => {
    expect(
      kinOwnerSignOutDetail({ devices: [here, device("phone")], recoveryCode: null, nowMs: now }),
    ).toBe("You stay signed in on 1 other device.");
    expect(
      kinOwnerSignOutDetail({
        devices: [here, device("phone"), device("tablet")],
        recoveryCode: null,
        nowMs: now,
      }),
    ).toBe("You stay signed in on 2 other devices.");
  });

  it("on the last device names the way back in, the recovery code only while it is unused", () => {
    const gone = device("old", { revokedAt: "2026-11-10T09:00:00.000Z" });
    expect(
      kinOwnerSignOutDetail({ devices: [here, gone], recoveryCode: unused, nowMs: now }),
    ).toMatch(/^This is the last device signed in as you\. To come back, use your recovery code/);
    for (const recoveryCode of [null, { usedAt: "2026-11-12T09:00:00.000Z" }])
      expect(kinOwnerSignOutDetail({ devices: [here], recoveryCode, nowMs: now })).toMatch(
        /you'll need a new sign-in link .* or a recovery code made first\.$/,
      );
  });

  it("on a phone, says it can be linked again from another device, or how back in from the last", () => {
    const phone = { recoveryCode: unused, nowMs: now, device: "phone" } as const;
    expect(kinOwnerSignOutDetail({ ...phone, devices: [here, device("laptop")] })).toBe(
      "You stay signed in on 1 other device. You can link this phone again from one of them.",
    );
    expect(kinOwnerSignOutDetail({ ...phone, devices: [here] })).toBe(
      "This is the last device signed in as you. To come back, use your recovery code, or a new sign-in link from the computer your Avalon Flow runs on.",
    );
    expect(kinOwnerSignOutDetail({ ...phone, devices: [here], recoveryCode: null })).toMatch(
      /you'll need a new sign-in link from the computer your Avalon Flow runs on/,
    );
  });

  it("first says the join links this device sent that nobody used stop working", () => {
    const sent = device("this", { current: true, invitesMade: 2 });
    expect(
      kinOwnerSignOutDetail({ devices: [sent, device("phone")], recoveryCode: null, nowMs: now }),
    ).toBe(
      "2 join links it made that nobody has used will stop working. You stay signed in on 1 other device.",
    );
    expect(
      kinOwnerSignOutDetail({
        devices: [sent],
        recoveryCode: null,
        nowMs: now,
        device: "phone",
      }),
    ).toMatch(/^2 join links it made .* working\. This is the last device signed in as you\./);
  });

  it("says the careful thing before the list has loaded", () => {
    expect(kinOwnerSignOutDetail({ devices: null, recoveryCode: null, nowMs: now })).toMatch(
      /^This is the last device/,
    );
  });
});

describe("kinOwnerPairLink", () => {
  it("is a pairing link at the public address, noted only when it can't leave this device", () => {
    expect(
      kinOwnerPairLink(
        { publicUrl: "https://ambermill.example", httpBaseUrl: "http://10.0.0.2:3773" },
        "a b",
      ),
    ).toEqual({ link: "https://ambermill.example/pair#token=a+b", note: null });
    expect(
      kinOwnerPairLink({ publicUrl: undefined, httpBaseUrl: "http://10.0.0.2:3773/" }, "t").note,
    ).toBeNull();
    expect(
      kinOwnerPairLink({ publicUrl: undefined, httpBaseUrl: "http://localhost:3773" }, "t").note,
    ).toMatch(/only works on this device/);
  });
});

describe("kinOwnerMayLink", () => {
  const full = {
    authenticated: true,
    scopes: [AuthAccessWriteScope, ...AuthStandardClientScopes],
  } as const;
  it("needs access:write, every scope the link hands out, and policy that allows remote clients", () => {
    expect(kinOwnerMayLink(full, undefined)).toBe(true);
    expect(kinOwnerMayLink(null, undefined)).toBe(false);
    expect(
      kinOwnerMayLink({ authenticated: true, scopes: [...AuthStandardClientScopes] }, undefined),
    ).toBe(AuthStandardClientScopes.some((scope) => scope === AuthAccessWriteScope));
    expect(
      kinOwnerMayLink(
        { authenticated: true, scopes: [AuthAccessWriteScope, "orchestration:read"] },
        undefined,
      ),
    ).toBe(false);
    const policy = (clients: ReadonlyArray<"local" | "remote">) => ({
      organization: "Invented Org",
      lockedSettings: [],
      limits: { clients },
    });
    expect(kinOwnerMayLink(full, policy(["local"]) as never)).toBe(false);
    expect(kinOwnerMayLink(full, policy(["local", "remote"]) as never)).toBe(true);
  });
});

describe("kinOwnerDeviceJustPaired", () => {
  it("names a device signed in since the link was made, never this one or one already there", () => {
    const known = new Set(["this", "phone"]);
    const here = device("this", { current: true });
    expect(kinOwnerDeviceJustPaired([here, device("phone")], known)).toBeNull();
    expect(kinOwnerDeviceJustPaired([here, device("phone"), device("laptop")], known)?.label).toBe(
      "laptop",
    );
  });
});
