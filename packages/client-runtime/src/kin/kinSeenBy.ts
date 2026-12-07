/** Typing indicators expire on the client 6 seconds after the last event. */
export const KIN_TYPING_TTL_MS = 6_000;
/** Past this many readers, "Seen by" shows a count instead of listing names. */
const KIN_SEEN_BY_NAME_LIMIT = 6;

export interface KinSeenByMember {
  readonly memberId: string;
  readonly displayName: string;
  readonly kind: "person" | "agent";
}

export type KinSeenByView =
  | { readonly kind: "none" }
  | { readonly kind: "names"; readonly names: ReadonlyArray<string> }
  | { readonly kind: "count"; readonly count: number };

export type KinTypingView =
  | { readonly kind: "none" }
  | { readonly kind: "one"; readonly name: string }
  | { readonly kind: "two"; readonly names: readonly [string, string] }
  | { readonly kind: "several"; readonly count: number };

/**
 * Display names of other people in the chat who have read through `seq`, in member order.
 * Excludes agents and the viewer's own member.
 */
export function kinSeenByNames(input: {
  readonly seq: number;
  readonly reads: Readonly<Record<string, number>>;
  readonly members: ReadonlyArray<KinSeenByMember>;
  readonly viewerMemberId: string | null;
}): ReadonlyArray<string> {
  if (input.seq <= 0) return [];
  const names: Array<string> = [];
  for (const member of input.members) {
    if (member.kind !== "person") continue;
    if (member.memberId === input.viewerMemberId) continue;
    if ((input.reads[member.memberId] ?? 0) >= input.seq) {
      names.push(member.displayName);
    }
  }
  return names;
}

/** Structured "Seen by" state so web and mobile render localized copy (count past 6 people). */
export function kinSeenByView(names: ReadonlyArray<string>): KinSeenByView {
  if (names.length === 0) return { kind: "none" };
  if (names.length > KIN_SEEN_BY_NAME_LIMIT) return { kind: "count", count: names.length };
  return { kind: "names", names };
}

/** Structured active-typists state (ignores expired entries and agents) for localized rendering. */
export function kinTypingView(input: {
  readonly typing: Readonly<Record<string, number>>;
  readonly members: ReadonlyArray<KinSeenByMember>;
  readonly now: number;
}): KinTypingView {
  const names: Array<string> = [];
  for (const member of input.members) {
    if (member.kind !== "person") continue;
    const expiresAt = input.typing[member.memberId];
    if (expiresAt !== undefined && expiresAt > input.now) {
      names.push(member.displayName);
    }
  }
  if (names.length === 0) return { kind: "none" };
  if (names.length === 1) return { kind: "one", name: names[0]! };
  if (names.length === 2) return { kind: "two", names: [names[0]!, names[1]!] };
  return { kind: "several", count: names.length };
}
