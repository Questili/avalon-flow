import type {
  AvalonConnection,
  AvalonConnectionState,
  AvalonConnectionsView,
  AvalonMyMailbox,
} from "@t3tools/contracts/avalonConnections";
import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";

import { avalonConnectionStatus, avalonMyMailboxes } from "./avalonConnections.ts";

/** Whose connections Settings → Connections shows at a time, for whoever manages the company's. */
export type AvalonConnectionSegment = "company" | "mine" | "team";

export const AVALON_CONNECTION_SEGMENTS = [
  { segment: "company", label: msg("Company") },
  { segment: "mine", label: msg({ context: "a tab: the reader's own connections" })`Mine` },
  { segment: "team", label: msg({ context: "a tab: teammates' own connections" })`Team` },
] as const satisfies ReadonlyArray<{
  readonly segment: AvalonConnectionSegment;
  readonly label: unknown;
}>;

export const AVALON_CONNECTION_SEGMENTS_COPY = {
  label: msg("Whose connections"),
  needsAttention: (label: string, resolve: M = mSource) =>
    resolve(msg`${{ label }}, needs attention`),
  teamEmpty: msg("No teammate has connected mail or a service of their own yet."),
  teamOwnersOnly: msg("Only owners see what teammates connected."),
} as const;

/** The Team tab with nothing in it: the host sends teammates' own connections only to owners. */
export const avalonTeamConnectionsEmpty = (ownerLevel: boolean) =>
  ownerLevel
    ? AVALON_CONNECTION_SEGMENTS_COPY.teamEmpty
    : AVALON_CONNECTION_SEGMENTS_COPY.teamOwnersOnly;

/** The segment holding a setting a search found, or null for one that names none of them. */
export const avalonConnectionSegmentAt = (at: string): AvalonConnectionSegment | null =>
  at === "avalon-own-mail" || at === "avalon-own-connections"
    ? "mine"
    : at.startsWith("avalon-")
      ? "company"
      : null;

/** How a connection is, as the colour of the dot on its logo. */
export type AvalonConnectionDot = "ok" | "warning" | "danger" | "off";

const DOTS = { ok: "ok", attention: "warning", error: "danger", muted: "off" } as const;

export const avalonConnectionDot = (connection: AvalonConnection): AvalonConnectionDot =>
  DOTS[avalonConnectionStatus(connection).tone];

interface PersonalConnection {
  readonly state: AvalonConnectionState;
  readonly needsSignInToSend?: boolean | undefined;
}

/** How a connection of someone's own is: its dot, and what is wrong in words, or null when fine. */
export function avalonPersonalStatus(
  connection: PersonalConnection,
  resolve: M = mSource,
): { readonly dot: AvalonConnectionDot; readonly problem: string | null } {
  if (connection.state === "needs_sign_in" || connection.needsSignInToSend === true)
    return { dot: "danger", problem: resolve(msg("Needs sign-in")) };
  if (connection.state === "error")
    return { dot: "danger", problem: resolve(msg("Can't connect")) };
  if (connection.state === "needs_review")
    return { dot: "warning", problem: resolve(msg("Needs a look")) };
  return { dot: "ok", problem: null };
}

const RANK = { danger: 0, warning: 1, off: 2, ok: 2 } as const;

/** What needs a person first, and otherwise the order they came in. */
export const avalonBrokenFirst = <A extends PersonalConnection>(
  connections: ReadonlyArray<A>,
): ReadonlyArray<A> =>
  [...connections].sort(
    (a, b) => RANK[avalonPersonalStatus(a).dot] - RANK[avalonPersonalStatus(b).dot],
  );

/** The segments with something broken in them, so choosing one never hides a problem in another. */
export function avalonBrokenSegments(
  view: Pick<AvalonConnectionsView, "connections" | "mailboxes" | "theirs"> | null,
  mine: AvalonMyMailbox | null,
  me: string | null,
): ReadonlySet<AvalonConnectionSegment> {
  const broken = (one: PersonalConnection) => avalonPersonalStatus(one).problem !== null;
  const own = mine === null ? [] : [...avalonMyMailboxes(mine), ...(mine.keyConnections ?? [])];
  const theirs = [...(view?.mailboxes ?? []), ...(view?.theirs ?? [])];
  return new Set<AvalonConnectionSegment>([
    ...((view?.connections ?? []).some((one) =>
      ["warning", "danger"].includes(avalonConnectionDot(one)),
    )
      ? (["company"] as const)
      : []),
    ...(own.some(broken) ? (["mine"] as const) : []),
    ...(theirs.some((one) => one.personId !== me && broken(one)) ? (["team"] as const) : []),
  ]);
}
