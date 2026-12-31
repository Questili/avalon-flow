import type {
  AvalonChatMember,
  AvalonChatMembersResult,
  AvalonMessage,
} from "@t3tools/contracts/avalonChat";
import { mSource, msg, part, plural, type M } from "gt-i18n";

/** Typing indicators expire on the client 6 seconds after the last event. */
export const AVALON_TYPING_TTL_MS = 6_000;
/** A person still typing tells the host again at most this often. */
export const AVALON_TYPING_SEND_EVERY_MS = 3_000;
/** Past this many readers, "Seen by" says a count; the names stay one hover or tap away. */
const AVALON_SEEN_BY_NAME_LIMIT = 2;

export interface AvalonSeenByMember {
  readonly memberId: string;
  readonly displayName: string;
  readonly kind: "person" | "agent";
}

export type AvalonSeenByView =
  | { readonly kind: "none" }
  | { readonly kind: "names"; readonly names: ReadonlyArray<string> }
  | { readonly kind: "count"; readonly count: number; readonly names: ReadonlyArray<string> };

export type AvalonTypingView =
  | { readonly kind: "none" }
  | { readonly kind: "one"; readonly name: string }
  | { readonly kind: "two"; readonly names: readonly [string, string] }
  | { readonly kind: "several"; readonly count: number };

/**
 * A group's current members as "Seen by" and typing read them. A person whose name another
 * person here shares reads with their handle too ("Sam @samlee"), so two Sams aren't one.
 */
export function avalonSeenByMembers(
  members: ReadonlyArray<AvalonChatMembersResult["members"][number]> | null,
  handles?: ReadonlyMap<string, string>,
): ReadonlyArray<AvalonSeenByMember> {
  const current = (members ?? []).filter((member) => member.leftAt === null);
  const people = new Map<string, number>();
  for (const member of current)
    if (member.principal._tag === "person") {
      const key = member.displayName.trim().toLowerCase();
      people.set(key, (people.get(key) ?? 0) + 1);
    }
  return current.map((member) => {
    const { principal } = member;
    if (principal._tag === "agent")
      return { memberId: member.memberId, displayName: member.displayName, kind: "agent" };
    const shared = (people.get(member.displayName.trim().toLowerCase()) ?? 0) > 1;
    const handle = shared ? (handles?.get(principal.personId)?.trim() ?? "") : "";
    return {
      memberId: member.memberId,
      displayName: handle === "" ? member.displayName : `${member.displayName} @${handle}`,
      kind: "person",
    };
  });
}

/** Someone else in the chat could see this person typing. */
export const avalonOtherPersonHere = (
  members: ReadonlyArray<AvalonChatMember> | null,
  viewerPersonId: string | null,
) =>
  (members ?? []).some(
    ({ leftAt, principal }) =>
      leftAt === null && principal._tag === "person" && principal.personId !== viewerPersonId,
  );

/**
 * Display names of other people in the chat who have read through `seq`, in member order.
 * Excludes agents (the host sends people's marks only) and the viewer's own member.
 */
export function avalonSeenByNames(input: {
  readonly seq: number;
  readonly seen: Readonly<Record<string, number>> | undefined;
  readonly members: ReadonlyArray<AvalonSeenByMember>;
  readonly viewerMemberId: string | null;
}): ReadonlyArray<string> {
  if (input.seq <= 0 || input.seen === undefined) return [];
  const names: Array<string> = [];
  for (const member of input.members) {
    if (member.kind !== "person") continue;
    if (member.memberId === input.viewerMemberId) continue;
    if ((input.seen[member.memberId] ?? 0) >= input.seq) names.push(member.displayName);
  }
  return names;
}

/** Structured "Seen by" state: names for one or two readers, a count past that. */
export function avalonSeenByView(names: ReadonlyArray<string>): AvalonSeenByView {
  if (names.length === 0) return { kind: "none" };
  if (names.length > AVALON_SEEN_BY_NAME_LIMIT)
    return { kind: "count", count: names.length, names };
  return { kind: "names", names };
}

/** "Seen by Meera", "Seen by Meera and Sam", "Seen by 3"; empty when nobody has. */
export function avalonSeenByText(view: AvalonSeenByView, resolve: M = mSource): string {
  switch (view.kind) {
    case "none":
      return "";
    case "names": {
      const [first, second] = view.names;
      return second === undefined
        ? resolve(msg`Seen by ${{ name: first }}`)
        : resolve(msg`Seen by ${{ first }} and ${{ second }}`);
    }
    case "count": {
      const { count } = view;
      return resolve(msg`Seen by ${{ count }}`);
    }
  }
}

/** The viewer's own latest message in the feed that others could read: where "Seen by" sits. */
export function avalonLatestOwnMessage(
  messages: ReadonlyArray<AvalonMessage>,
  viewerPersonId: string | null,
): { readonly messageId: string; readonly seq: number } | null {
  if (viewerPersonId === null) return null;
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]!;
    if (message.author._tag !== "human" || message.author.personId !== viewerPersonId) continue;
    if (message.status !== "posted") continue;
    return { messageId: message.messageId, seq: message.seq };
  }
  return null;
}

/** Other people typing now (expired marks and agents dropped), for localized rendering. */
export function avalonTypingView(input: {
  readonly typing: Readonly<Record<string, number>> | undefined;
  readonly members: ReadonlyArray<AvalonSeenByMember>;
  readonly now: number;
  readonly viewerMemberId?: string | null;
}): AvalonTypingView {
  if (input.typing === undefined) return { kind: "none" };
  const names: Array<string> = [];
  for (const member of input.members) {
    if (member.kind !== "person" || member.memberId === input.viewerMemberId) continue;
    const expiresAt = input.typing[member.memberId];
    if (expiresAt !== undefined && expiresAt > input.now) names.push(member.displayName);
  }
  if (names.length === 0) return { kind: "none" };
  if (names.length === 1) return { kind: "one", name: names[0]! };
  if (names.length === 2) return { kind: "two", names: [names[0]!, names[1]!] };
  return { kind: "several", count: names.length };
}

/** "Meera is typing", "Meera and Sam are typing", "3 people are typing"; empty for none. */
export function avalonTypingText(view: AvalonTypingView, resolve: M = mSource): string {
  switch (view.kind) {
    case "none":
      return "";
    case "one":
      return resolve(msg`${{ name: view.name }} is typing`);
    case "two": {
      const [first, second] = view.names;
      return resolve(msg`${{ first }} and ${{ second }} are typing`);
    }
    case "several": {
      const { count } = view;
      return resolve(
        msg`${plural(
          { count },
          { one: part`${{ count }} person is typing`, other: part`${{ count }} people are typing` },
        )}`,
      );
    }
  }
}

/** Milliseconds until the next typing mark lapses, so the line can drop it then; null for none. */
export function avalonTypingNextLapse(
  typing: Readonly<Record<string, number>> | undefined,
  now: number,
): number | null {
  let next: number | null = null;
  for (const expiresAt of Object.values(typing ?? {})) {
    if (expiresAt <= now) continue;
    if (next === null || expiresAt < next) next = expiresAt;
  }
  return next === null ? null : next - now;
}

/**
 * Tells the host this person is typing at most every few seconds, and that they stopped once, on
 * send, on leaving the box or on emptying it. `send` is the caller's `avalon.chat.typing` command.
 */
export function avalonTypingSender(send: (typing: boolean) => void, now: () => number) {
  let lastSent: number | null = null;
  const stopped = () => {
    if (lastSent === null) return;
    lastSent = null;
    send(false);
  };
  const typed = (hasText: boolean) => {
    if (!hasText) return stopped();
    const at = now();
    if (lastSent !== null && at - lastSent < AVALON_TYPING_SEND_EVERY_MS) return;
    lastSent = at;
    send(true);
  };
  return { typed, stopped };
}
