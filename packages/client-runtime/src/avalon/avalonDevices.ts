import {
  AuthAccessWriteScope,
  AuthStandardClientScopes,
  sessionGrantsScope,
  type SessionGrantInput,
} from "@t3tools/contracts/auth";
import {
  AVALON_DEVICE_LINK_TTL_MINUTES,
  avalonIsLocalOnlyHost,
  type AvalonPersonDevice,
} from "@t3tools/contracts/avalonPeople";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import {
  managedCapabilityDenial,
  type ManagedPolicySummary,
} from "@t3tools/contracts/managedPolicy";
import { mSource, msg, part, plural, type M } from "gt-i18n";

import { avalonFailureText } from "./avalonAnswers.ts";
import type { AvalonDevice } from "./avalonDevice.ts";
import { formatAvalonTime } from "./avalonScreenState.ts";
import { AVALON_INVITE_LOCAL_ONLY_NOTE } from "./avalonTeam.ts";

export const AVALON_DEVICES_COPY = {
  loadFailed: msg("Couldn't load devices"),
  title: msg("Your devices"),
  theirTitle: "Devices",
  theirEmpty: "Not signed in anywhere.",
  rowDetail: "Phones and browsers signed in as you",
  footer: "Devices stay signed in while you use them. One left unused for 30 days signs out.",
  empty: "No devices linked yet.",
  link: msg("Link a device"),
  linkDetail: `Makes a one-time link that works for ${AVALON_DEVICE_LINK_TTL_MINUTES} minutes.`,
  replaces: "Making a new one cancels this one.",
  renew: "Make a new link",
  dropped:
    "The connection dropped before the link could be shown. Make a new link once you're back online.",
  scan: "Scan this with the new phone, or open the link in the new browser.",
  expired: "This link has run out",
  expiredDetail: `Links work for ${AVALON_DEVICE_LINK_TTL_MINUTES} minutes. Make a new one for the device.`,
  remove: "Remove",
  thisDevice: "This device",
  ownerFooter: "Removing a device signs it out right away.",
} as const;

/** A device signed out on purpose and kept out, which an owner may let back in. */
export const AVALON_DEVICE_BACK_IN = {
  detail: msg("Signed out on purpose. It can't sign in again until you let it back in."),
  // Once let back in, a device still in the owner's Avalon Flow account can sign in again there.
  connect: msg(
    "If it's still signed in to your Avalon Flow account, letting it back in lets it sign in again without a new link.",
  ),
  /** For whoever sees the row but can't let it in: a co-owner, or a session that doesn't manage access. */
  readOnly: msg(
    "Signed out on purpose. Ask the owner, or use a device that can manage access, to let it back in.",
  ),
  action: msg("Let back in"),
  done: msg("It can sign in again now: pair it the usual way."),
  /** Nothing was kept out: never signed out on purpose, or let back in already. */
  notKeptOut: msg("It isn't kept out, so it can already pair the usual way."),
  failed: msg("Couldn't let that device back in."),
  /** The confirm's words: what the press does, and the hosted account case it opens. */
  confirm: msg(
    "It can link again with a new device link. If it's still signed in to your Avalon Flow account, it can also sign in again there without one, right away.",
  ),
} as const;

/** The confirm's title before a device is let back in. */
export const avalonLetBackInTitle = (device: AvalonPersonDevice, resolve: M = mSource) =>
  resolve(msg`Let ${{ name: avalonDeviceLabel(device) }} back in?`);

/** Signed out on purpose and still kept out: the rows that offer Let back in. */
export const avalonBlockedDevices = (devices: ReadonlyArray<AvalonPersonDevice>) =>
  devices.filter((device) => device.blocked === true);

/** Signed in now: not removed and not run out. A device with no session left is gone too. */
export function avalonActiveDevices(
  devices: ReadonlyArray<AvalonPersonDevice>,
  nowMs: number,
): ReadonlyArray<AvalonPersonDevice> {
  const recent = (device: AvalonPersonDevice) =>
    Date.parse(device.lastConnectedAt ?? device.boundAt) || 0;
  return devices
    .filter(
      (device) =>
        device.revokedAt === null &&
        device.expiresAt !== null &&
        Date.parse(device.expiresAt) > nowMs,
    )
    .sort(
      (left, right) =>
        Number(right.current === true) - Number(left.current === true) ||
        recent(right) - recent(left),
    );
}

export function avalonDeviceLabel(device: AvalonPersonDevice): string {
  if (device.label !== null) return device.label;
  if (device.deviceType === "mobile") return "Phone";
  if (device.deviceType === "desktop") return "Computer";
  return "Device";
}

// oxlint-disable effecttsgo/global-date -- the shared clock-and-day labels take a Date.
/** "Linked 3 Nov · Last connected 9:41 · Signs out 1 Dec if unused" */
export function avalonDeviceLine(
  device: AvalonPersonDevice,
  now: Date,
  resolve: M = mSource,
): string {
  const linked = new Date(device.boundAt);
  const day =
    linked.toDateString() === now.toDateString() ? "today" : formatAvalonWhen(linked, "date");
  const used =
    device.lastConnectedAt === null || device.lastConnectedAt === undefined
      ? ""
      : ` · Last connected ${formatAvalonTime(new Date(device.lastConnectedAt), now)}`;
  const signsOut =
    device.expiresAt === null
      ? ""
      : (() => {
          const expires = new Date(device.expiresAt);
          const date = formatAvalonWhen(
            expires,
            expires.getFullYear() === now.getFullYear() ? "date" : "dateYear",
          );
          return ` · ${resolve(msg`Signs out ${{ date }} if unused`)}`;
        })();
  return `Linked ${day}${used}${signsOut}`;
}

/** Whether the asking device may remove this one. Older hosts don't say, and allowed it. */
export function avalonDeviceRemovable(device: AvalonPersonDevice): boolean {
  return device.removable !== false;
}

/**
 * The device a link this one just made brought in: linked from this device since the link was
 * made. Read from the host's list, so a list that loads late can't name an old device.
 */
export function avalonDeviceJustLinked(
  devices: ReadonlyArray<AvalonPersonDevice>,
  linkId: string,
): AvalonPersonDevice | null {
  return devices.find((device) => device.linkId === linkId) ?? null;
}

/** The teammate join links a device sent that nobody used, which end with it; null when none. */
const avalonInvitesEndLine = (count: number, resolve: M = mSource): string | null =>
  count === 0
    ? null
    : resolve(
        msg`${plural(
          { count },
          {
            one: part`${{ count }} join link it made that nobody has used will stop working.`,
            other: part`${{ count }} join links it made that nobody has used will stop working.`,
          },
        )}`,
      );

/** The confirmation before a device is signed out, naming only what goes with it. */
export function avalonRemoveDeviceCopy(
  device: AvalonPersonDevice,
  mine: boolean,
  resolve: M = mSource,
): { readonly title: string; readonly detail: string } {
  const keys = device.keysMade ?? 0;
  const invites = avalonInvitesEndLine(device.invitesMade ?? 0, resolve);
  const ends = `${
    keys === 0 ? "" : ` This also ends the coding-agent ${keys === 1 ? "key" : "keys"} made on it.`
  }${invites === null ? "" : ` ${invites}`}`;
  return {
    title: `Remove ${avalonDeviceLabel(device)}?`,
    detail:
      device.current === true
        ? `It's signed out right away.${ends} This is the device you're using, so you'll be signed out here and need a new link to come back.`
        : mine
          ? `It's signed out right away.${ends} Your other devices stay signed in. Linking it again needs a new link.`
          : `It's signed out right away.${ends} Their other devices stay signed in.`,
  };
}

/**
 * How long a fresh link still works, to the minute. `nowMs` may trail the real time by up to a
 * minute (the shared minute tick), so the count is capped at the code's lifetime: a teammate's
 * link's, or the owner's pairing link's (`avalonLinkLifetimeMinutes`).
 */
export function avalonDeviceLinkLeft(
  expiresAt: string,
  nowMs: number,
  lifetimeMinutes: number = AVALON_DEVICE_LINK_TTL_MINUTES,
): { readonly expired: true } | { readonly expired: false; readonly text: string } {
  const remaining = Date.parse(expiresAt) - nowMs;
  if (remaining <= 0) return { expired: true };
  const minutes = Math.min(lifetimeMinutes, Math.ceil(remaining / 60_000));
  const until = formatAvalonWhen(Date.parse(expiresAt), "time");
  return {
    expired: false,
    text: `Works once, until ${until} (${minutes} ${minutes === 1 ? "minute" : "minutes"} left).`,
  };
}

/** A link's lifetime in whole minutes, read from when it was made and when the host ends it. */
export const avalonLinkLifetimeMinutes = (expiresAt: string, madeAtMs: number) =>
  Math.max(1, Math.round((Date.parse(expiresAt) - madeAtMs) / 60_000));

/** Why no link was made, in the person's words. */
export function avalonDeviceLinkProblem(error: unknown): string {
  return avalonFailureText(error, "Couldn't make a link.", {
    refused: "Your account can't link devices here.",
  });
}

export function avalonRemoveDeviceProblem(error: unknown): string {
  return avalonFailureText(error, "Couldn't remove that device.", {
    refused: "You aren't allowed to remove that device.",
    gone: "That device was already signed out.",
  });
}

/** The owner's own sign-in link and sign-out, which pair with the host rather than join a team. */
export const AVALON_OWNER_DEVICE_COPY = {
  signOut: {
    browser: msg("Sign out of this browser"),
    phone: msg("Sign out of this phone"),
  },
  signOutTitle: {
    browser: msg("Sign out of this browser?"),
    phone: msg("Sign out of this phone?"),
  },
  signOutRow: msg("Your team and its chats stay as they are."),
  signOutAction: msg("Sign out"),
  signOutFailed: msg("Couldn't sign out. Nothing changed."),
  lastWithCode: msg(
    "This is the last device signed in as you. To come back, use your recovery code, or a new sign-in link from the computer your Avalon Flow runs on.",
  ),
  lastNoCode: msg(
    "This is the last device signed in as you. To come back, you'll need a new sign-in link from the computer your Avalon Flow runs on, or a recovery code made first.",
  ),
  linkExpired: msg("This link has run out. Make a new one for the device."),
  /** The phone signs out on the host; a new link from another of the owner's devices brings it back. */
  phoneLinkAgain: msg("You can link this phone again from one of them."),
} as const;

/**
 * What signing out tells the owner first: how many other devices stay signed in, counted from the
 * host's list so one they don't know is noticed, or, on the last one, how they get back in. A
 * co-owner can't make the owner a link, so a co-owner changes nothing.
 */
export function avalonOwnerSignOutDetail(
  input: {
    readonly devices: ReadonlyArray<AvalonPersonDevice> | null;
    readonly recoveryCode: { readonly usedAt: string | null } | null;
    readonly nowMs: number;
    /** A phone adds where it can be linked again from. */
    readonly device?: AvalonDevice;
  },
  resolve: M = mSource,
): string {
  const phone = input.device === "phone";
  // Until the list has loaded, say the careful thing.
  const others =
    input.devices === null
      ? 0
      : avalonActiveDevices(input.devices, input.nowMs).filter((device) => device.current !== true)
          .length;
  const invites = avalonInvitesEndLine(
    input.devices?.find((device) => device.current === true)?.invitesMade ?? 0,
    resolve,
  );
  const stay = (line: string) =>
    `${invites === null ? "" : `${invites} `}${
      phone ? `${line} ${resolve(AVALON_OWNER_DEVICE_COPY.phoneLinkAgain)}` : line
    }`;
  if (others > 0)
    return stay(
      resolve(
        msg`${plural(
          { count: others },
          {
            one: part`You stay signed in on ${{ count: others }} other device.`,
            other: part`You stay signed in on ${{ count: others }} other devices.`,
          },
        )}`,
      ),
    );
  const last = resolve(
    input.recoveryCode !== null && input.recoveryCode.usedAt === null
      ? AVALON_OWNER_DEVICE_COPY.lastWithCode
      : AVALON_OWNER_DEVICE_COPY.lastNoCode,
  );
  return invites === null ? last : `${invites} ${last}`;
}

/** The sign-out's words for the device it runs on. */
export const avalonOwnerSignOutCopy = (device: AvalonDevice, resolve: M = mSource) => ({
  button: resolve(AVALON_OWNER_DEVICE_COPY.signOut[device]),
  title: resolve(AVALON_OWNER_DEVICE_COPY.signOutTitle[device]),
});

/**
 * Whether this session may make the owner's link for a new device, as Sharing & access's Create
 * link may: the host hands out only scopes the caller holds, and managed policy may forbid remote
 * clients outright.
 */
export function avalonOwnerMayLink(
  session: SessionGrantInput | null,
  policy: ManagedPolicySummary | undefined,
): boolean {
  return (
    session !== null &&
    [AuthAccessWriteScope, ...AuthStandardClientScopes].every((scope) =>
      sessionGrantsScope(session, scope),
    ) &&
    managedCapabilityDenial(policy, "remoteClients") === undefined
  );
}

/**
 * The owner's device that a pairing link just brought in: one signed in now that wasn't when the
 * link was made. Owner devices carry no link id, so the list gaining a row is how it shows.
 */
export function avalonOwnerDeviceJustPaired(
  devices: ReadonlyArray<AvalonPersonDevice>,
  known: ReadonlySet<string>,
): AvalonPersonDevice | null {
  return devices.find((device) => device.current !== true && !known.has(device.sessionId)) ?? null;
}

/**
 * The owner's pairing link for a new device, at the host's public address when it has one. A
 * pairing link may be plain http on a home network, so only a this-device-only address is noted.
 */
export function avalonOwnerPairLink(
  address: { readonly publicUrl: string | undefined; readonly httpBaseUrl: string },
  credential: string,
): { readonly link: string; readonly note: string | null } {
  const url = new URL("/pair", address.publicUrl ?? address.httpBaseUrl);
  url.hash = new URLSearchParams([["token", credential]]).toString();
  const link = url.toString();
  return {
    link,
    note: avalonIsLocalOnlyHost(url.hostname) ? AVALON_INVITE_LOCAL_ONLY_NOTE : null,
  };
}
