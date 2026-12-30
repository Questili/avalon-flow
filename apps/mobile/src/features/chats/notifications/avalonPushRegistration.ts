import {
  AVALON_THIS_PHONE_COPY,
  type AvalonPhoneLeaver,
} from "@t3tools/client-runtime/avalon/avalonDevice";
import type { AvalonHost } from "@t3tools/client-runtime/avalon/avalonHost";
import type { AvalonOrgId, AvalonOrgsListResult } from "@t3tools/contracts/avalonChat";
import { AvalonPushError, type AvalonPushRegisterDeviceInput } from "@t3tools/contracts/avalonPush";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";
import type { M } from "gt-react-native";

const isAvalonPushError = Schema.is(AvalonPushError);

interface AvalonPushTarget {
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
  /** The person this session is in that org; a refusal holds only for them. */
  readonly personId: string;
  readonly token: string;
}

const targetKey = (target: AvalonPushTarget) =>
  `${target.environmentId}\u0000${target.orgId}\u0000${target.personId}\u0000${target.token}`;

/**
 * Tokens a host holds for another person. That answer is final for this person: the token isn't
 * sent to that org again until it or the signed-in person changes, and each refusal is noted once.
 */
export function createAvalonPushRefusals() {
  const refused = new Set<string>();
  return {
    isRefused: (target: AvalonPushTarget) => refused.has(targetKey(target)),
    /** True the first time `error` refuses `target` for good. */
    note: (target: AvalonPushTarget, error: unknown): boolean => {
      if (!isAvalonPushError(error) || error.reason !== "registered_to_someone_else") return false;
      const key = targetKey(target);
      if (refused.has(key)) return false;
      refused.add(key);
      return true;
    },
  };
}

/**
 * What push registration does with the OS permission. Connecting never prompts: the prompt waits
 * for an Avalon moment that explains it (opening a chat, the Avalon notifications row) and shows once.
 */
export function avalonPushPermissionStep(
  permission: { readonly granted: boolean; readonly canAskAgain: boolean },
  request: { readonly wanted: boolean; readonly asked: boolean },
): "register" | "ask" | "wait" {
  if (permission.granted) return "register";
  return request.wanted && !request.asked && permission.canAskAgain ? "ask" : "wait";
}

/**
 * Where this phone's token goes: the usual Avalon host once it answered. Never a computer standing
 * in for it, which can be another company's; a token it already holds stays there.
 */
export function avalonPushHost(host: AvalonHost) {
  if (host._tag !== "host" || !host.connected || host.standInFor !== undefined) return null;
  return host.probe._tag === "ready"
    ? { environmentId: host.environmentId, orgs: host.probe.orgs }
    : null;
}

/**
 * The orgs to take this phone's token back from before it forgets `environmentId`: those its
 * live answer names, else those its last saved answer did.
 */
export function avalonPushLeaveOrgs(
  host: AvalonHost,
  environmentId: EnvironmentId,
  cached: AvalonOrgsListResult | null,
): ReadonlyArray<AvalonOrgId> {
  const live =
    host._tag === "host" && host.environmentId === environmentId && host.probe._tag === "ready"
      ? host.probe.orgs.me
      : [];
  return [...new Set([...live, ...(cached?.me ?? [])].map(({ orgId }) => orgId))];
}

/**
 * Holds back push registration for a host this phone is forgetting. `fence` waits for any
 * registration already sent there, so the host sees it before the unregister that follows.
 */
export function createAvalonPushFence() {
  const fenced = new Set<EnvironmentId>();
  const inFlight = new Map<EnvironmentId, Set<Promise<unknown>>>();
  return {
    allows: (environmentId: EnvironmentId) => !fenced.has(environmentId),
    /** Call in the same tick as `allows` said yes, with the registration just sent. */
    track: (environmentId: EnvironmentId, sent: Promise<unknown>) => {
      const held = inFlight.get(environmentId) ?? new Set();
      inFlight.set(environmentId, held);
      held.add(sent);
      const done = () => held.delete(sent);
      sent.then(done, done);
    },
    fence: async (environmentId: EnvironmentId) => {
      fenced.add(environmentId);
      await Promise.allSettled(inFlight.get(environmentId) ?? []);
    },
    release: (environmentId: EnvironmentId) => {
      fenced.delete(environmentId);
    },
  };
}

/**
 * Whether leaving took this phone's alerts back: `nothing` when the host names no org of
 * this person's or the phone has no push token (so no host can hold one), `confirmed` when
 * every org answered, else `unconfirmed`.
 */
export function avalonPushLeaveOutcome(input: {
  readonly orgs: number;
  /** One per org; null when it timed out or couldn't be sent; `no token` when there was none to send. */
  readonly answers: ReadonlyArray<boolean | null> | "no token" | null;
}): AvalonPushLeave {
  if (input.orgs === 0 || input.answers === "no token") return "nothing";
  return input.answers !== null &&
    input.answers.length === input.orgs &&
    input.answers.every((ok) => ok === true)
    ? "confirmed"
    : "unconfirmed";
}

export type AvalonPushLeave = "nothing" | "confirmed" | "unconfirmed";

/**
 * The one notice after leaving a team's computers: none unless one that names this person's org
 * didn't take the phone's notices back. One that never named an org can't notify, so says nothing.
 */
export function avalonPushLeaveNotice(
  input: {
    readonly team: string;
    readonly leaver: AvalonPhoneLeaver;
    readonly left: ReadonlyArray<{ readonly computer: string; readonly outcome: AvalonPushLeave }>;
  },
  m: M,
): { readonly title: string; readonly detail: string } | null {
  const computers = input.left
    .filter((one) => one.outcome === "unconfirmed")
    .map((one) => one.computer);
  return computers.length === 0
    ? null
    : {
        title: m(AVALON_THIS_PHONE_COPY.stillNotifiesTitle(input.team)),
        detail: AVALON_THIS_PHONE_COPY.stillNotifiesDetail({ computers, leaver: input.leaver }, m),
      };
}

/** Phones Avalon can notify: an iPhone through APNs, an Android phone through FCM. */
export type AvalonPushOs = "ios" | "android";

export const avalonPushOs = (os: string): AvalonPushOs | null =>
  os === "ios" || os === "android" ? os : null;

/** The OS's token as Avalon stores it: APNs' hex in lowercase; FCM's is case-sensitive, kept as is. */
export const avalonPushToken = (os: AvalonPushOs, raw: unknown) =>
  os === "ios" ? String(raw).toLowerCase() : String(raw);

/**
 * The one registration both phones send; FCM has no sandbox, so Android says `production`. Only
 * advertise quiet delivery once Android has confirmed a low-importance channel.
 */
export function avalonPushRegisterInput(input: {
  readonly os: AvalonPushOs;
  readonly orgId: AvalonOrgId;
  readonly token: string;
  readonly sandbox: boolean;
  readonly quietChannel?: boolean;
}): AvalonPushRegisterDeviceInput {
  return {
    orgId: input.orgId,
    token: input.token,
    platform: input.os,
    apsEnvironment: input.os === "ios" && input.sandbox ? "development" : "production",
    ...(input.os === "android" ? { quietChannel: input.quietChannel === true } : {}),
    // This build removes a notification by its topic when the host withdraws it.
    withdraws: true,
  };
}
