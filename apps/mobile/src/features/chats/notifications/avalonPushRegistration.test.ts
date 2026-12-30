import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { AvalonPushError } from "@t3tools/contracts/avalonPush";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { mSource } from "gt-react-native";
import { describe, expect, it } from "vite-plus/test";

import {
  createAvalonPushFence,
  createAvalonPushRefusals,
  avalonPushHost,
  avalonPushLeaveOrgs,
  avalonPushLeaveNotice,
  avalonPushLeaveOutcome,
  avalonPushPermissionStep,
  avalonPushRegisterInput,
  avalonPushToken,
} from "./avalonPushRegistration";

const env = EnvironmentId.make("env-1");
const refusal = (reason: AvalonPushError["reason"]) =>
  new AvalonPushError({ reason, message: reason });

describe("createAvalonPushRefusals", () => {
  it("keeps a token registered to someone else out of that org for this person, noting it once", () => {
    const refusals = createAvalonPushRefusals();
    const target = { environmentId: env, orgId: "org-a", personId: "p-1", token: "abc" };
    expect(refusals.note(target, refusal("registered_to_someone_else"))).toBe(true);
    expect(refusals.isRefused(target)).toBe(true);
    // A later session hits the same answer without logging again.
    expect(refusals.note(target, refusal("registered_to_someone_else"))).toBe(false);
    // Another org, or a new token, still registers.
    expect(refusals.isRefused({ ...target, orgId: "org-b" })).toBe(false);
    expect(refusals.isRefused({ ...target, token: "def" })).toBe(false);
    // So does the same token once another person signs in on that host.
    expect(refusals.isRefused({ ...target, personId: "p-2" })).toBe(false);
  });

  it.each(["unavailable", "disabled", "not_member"] as const)("retries after %s", (reason) => {
    const refusals = createAvalonPushRefusals();
    const target = { environmentId: env, orgId: "org-a", personId: "p-1", token: "abc" };
    expect(refusals.note(target, refusal(reason))).toBe(false);
    expect(refusals.isRefused(target)).toBe(false);
  });
});

describe("avalonPushPermissionStep", () => {
  const undecided = { granted: false, canAskAgain: true };
  it("never prompts on connect; asks only once an Avalon moment wants notifications", () => {
    expect(avalonPushPermissionStep(undecided, { wanted: false, asked: false })).toBe("wait");
    expect(avalonPushPermissionStep(undecided, { wanted: true, asked: false })).toBe("ask");
    expect(avalonPushPermissionStep(undecided, { wanted: true, asked: true })).toBe("wait");
  });

  it("registers whenever permission is already granted, and never asks after a refusal", () => {
    const granted = { granted: true, canAskAgain: true };
    expect(avalonPushPermissionStep(granted, { wanted: false, asked: false })).toBe("register");
    const refused = { granted: false, canAskAgain: false };
    expect(avalonPushPermissionStep(refused, { wanted: true, asked: false })).toBe("wait");
  });
});

describe("avalonPushHost", () => {
  const orgs = { orgs: [], me: [] };
  const ready = { _tag: "ready", orgs } as const;
  it("registers with the usual host, never with one standing in for it", () => {
    const usual = { _tag: "host", environmentId: env, connected: true, probe: ready } as const;
    expect(avalonPushHost(usual)).toEqual({ environmentId: env, orgs });
    const other = EnvironmentId.make("env-2");
    expect(avalonPushHost({ ...usual, environmentId: other, standInFor: env })).toBeNull();
    expect(avalonPushHost({ ...usual, connected: false })).toBeNull();
  });
});

describe("avalonPushLeaveOrgs", () => {
  const me = (orgId: string) => ({
    orgId: AvalonOrgId.make(orgId),
    personId: AvalonPersonId.make(`p-${orgId}`),
  });
  const host = (environmentId: EnvironmentId, orgIds: ReadonlyArray<string>) =>
    ({
      _tag: "host",
      environmentId,
      connected: true,
      probe: { _tag: "ready", orgs: { orgs: [], me: orgIds.map(me) } },
    }) as const;

  it("takes the token back from every org the leaving host names, live or saved", () => {
    const cached = { orgs: [], me: [me("org-b"), me("org-c")] };
    expect(avalonPushLeaveOrgs(host(env, ["org-a", "org-b"]), env, cached)).toEqual([
      "org-a",
      "org-b",
      "org-c",
    ]);
    // A team this phone holds but isn't showing goes by its saved answer only.
    const other = EnvironmentId.make("env-2");
    expect(avalonPushLeaveOrgs(host(other, ["org-x"]), env, cached)).toEqual(["org-b", "org-c"]);
    expect(avalonPushLeaveOrgs({ _tag: "searching" }, env, null)).toEqual([]);
  });
});

describe("leaving a host", () => {
  it("lets a registration already sent land before the unregister, and sends no new one", async () => {
    const fence = createAvalonPushFence();
    const order: Array<string> = [];
    let land = () => {};
    const sent = new Promise<void>((resolve) => {
      land = () => {
        order.push("registered");
        resolve();
      };
    });
    expect(fence.allows(env)).toBe(true);
    fence.track(env, sent);
    const fenced = fence.fence(env).then(() => order.push("unregister"));
    expect(fence.allows(env)).toBe(false);
    expect(fence.allows(EnvironmentId.make("env-2"))).toBe(true);
    land();
    await fenced;
    expect(order).toEqual(["registered", "unregister"]);
    // Joining the same host again registers as before.
    fence.release(env);
    expect(fence.allows(env)).toBe(true);
  });

  it("says the alerts stopped only when every org there answered", () => {
    expect(avalonPushLeaveOutcome({ orgs: 0, answers: null })).toBe("nothing");
    expect(avalonPushLeaveOutcome({ orgs: 2, answers: [true, true] })).toBe("confirmed");
    // Refused, timed out, or not sent because the host was offline.
    expect(avalonPushLeaveOutcome({ orgs: 2, answers: [true, false] })).toBe("unconfirmed");
    expect(avalonPushLeaveOutcome({ orgs: 1, answers: null })).toBe("unconfirmed");
    // A phone the OS gives no push token (a build without FCM, a simulator) never registered one.
    expect(avalonPushLeaveOutcome({ orgs: 2, answers: "no token" })).toBe("nothing");

    // Signing out of a team leaves each of its computers: one notice at most, naming who didn't answer.
    const left = [
      { computer: "Studio desktop", outcome: "confirmed" },
      { computer: "Old laptop", outcome: "nothing" },
    ] as const;
    expect(
      avalonPushLeaveNotice({ team: "Ambermill", leaver: "teammate", left }, mSource),
    ).toBeNull();
    const silent = [
      ...left,
      { computer: "Spare (10.0.0.4:3773)", outcome: "unconfirmed" },
      { computer: "Spare (10.0.0.5:3773)", outcome: "unconfirmed" },
    ] as const;
    expect(
      avalonPushLeaveNotice({ team: "Ambermill", leaver: "teammate", left: silent }, mSource),
    ).toEqual({
      title: "Ambermill may still notify this phone",
      detail:
        "You're signed out on this phone. Spare (10.0.0.4:3773) and Spare (10.0.0.5:3773) didn't confirm that alerts stopped. Ask your team owner to remove this phone from your devices.",
    });
    const one = [...left, { computer: "Spare", outcome: "unconfirmed" }] as const;
    expect(
      avalonPushLeaveNotice({ team: "Ambermill", leaver: "owner", left: one }, mSource)?.detail,
    ).toBe(
      "You're signed out on this phone. Spare didn't confirm that alerts stopped. On another device, open Your devices and remove this phone.",
    );
    expect(
      avalonPushLeaveNotice({ team: "Ambermill", leaver: "coOwner", left: one }, mSource)?.detail,
    ).toBe(
      "You're signed out on this phone. Spare didn't confirm that alerts stopped. On another device, open Your devices and remove this phone.",
    );
  });
});

describe("avalonPushRegisterInput", () => {
  it("builds the same registration on Android as on an iPhone, with the platform and its token", () => {
    const orgId = AvalonOrgId.make("org-a");
    const fcm = "dQw4w9WgXcQ:APA91bH-Mixed_Case-Token";
    expect(avalonPushToken("ios", "ABCDEF0123")).toBe("abcdef0123");
    expect(avalonPushToken("android", fcm)).toBe(fcm);
    const ios = avalonPushRegisterInput({ os: "ios", orgId, token: "abcdef0123", sandbox: true });
    const phone = { os: "android", orgId, token: fcm, sandbox: true } as const;
    expect(avalonPushRegisterInput(phone).quietChannel).toBe(false);
    const android = avalonPushRegisterInput({ ...phone, quietChannel: true });
    expect(ios).toEqual({
      orgId,
      token: "abcdef0123",
      platform: "ios",
      apsEnvironment: "development",
      withdraws: true,
    });
    expect(android).toEqual({
      ...ios,
      token: fcm,
      platform: "android",
      apsEnvironment: "production",
      // This build has the quiet channel, so quiet hours list pushes there.
      quietChannel: true,
    });
    expect(
      avalonPushRegisterInput({ os: "ios", orgId, token: "abcdef0123", sandbox: false })
        .apsEnvironment,
    ).toBe("production");
  });
});
