import type { AvalonPersonId } from "./avalonChat.ts";
import type {
  AvalonRecordState,
  AvalonWorkMoveGroup,
  AvalonWorkMoveUnder,
  AvalonWorkPrincipal,
} from "./avalonWork.ts";

/** What decides whose move an open task is, read the same from a list row or a record. */
export interface AvalonWorkMoveFacts {
  readonly state: AvalonRecordState;
  readonly owner: AvalonWorkPrincipal;
  readonly waitingOn: AvalonWorkPrincipal | null;
  readonly late: boolean;
  /** False while an agent only suggested it. */
  readonly confirmed: boolean;
  /** The person on record as asking for it, when one is. */
  readonly askedBy: AvalonPersonId | null;
  readonly givenBy: AvalonWorkPrincipal | null;
  /** A draft to send or a question about it waits on the reader in a chat they read. */
  readonly card: boolean;
  /** Handed back to its holder and not changed since (`avalonWorkHandedBackOpen`). */
  readonly handedBackOpen?: boolean;
  /** Someone asked its holder where it stands today. */
  readonly askedToday?: boolean;
  /** People and agents on it besides its holder. */
  readonly alsoOn?: ReadonlyArray<AvalonWorkPrincipal>;
  /** Unread message from someone else in the task's linked discussion chat. */
  readonly unreadDiscussion?: boolean;
}

/**
 * A hand-back still asks its holder something until the task changes after it came back: the
 * hand-back itself stamps both times alike. The row's "handed this back" line reads the same.
 */
export const avalonWorkHandedBackOpen = (handedBackMs: number | null, updatedMs: number): boolean =>
  handedBackMs !== null && updatedMs <= handedBackMs;

const isPerson = (who: AvalonWorkPrincipal | null, personId: AvalonPersonId) =>
  who !== null && who._tag === "person" && who.personId === personId;

/**
 * Whose move an open task is for this reader; null once it is closed. Needs you: a card waits on
 * them, a suggestion waits for their keep (owner level), it waits on them, they hold it, or it is
 * late with someone they asked or are on it with. Waiting: they asked someone or are on it with its
 * holder, or what they hold waits on someone.
 */
export function avalonWorkMove(
  task: AvalonWorkMoveFacts,
  reader: { readonly personId: AvalonPersonId; readonly ownerLevel: boolean },
): AvalonWorkMoveGroup | null {
  if (task.state === "done" || task.state === "dropped") return null;
  const me = reader.personId;
  if (task.card) return "needsYou";
  if (!task.confirmed && reader.ownerLevel) return "needsYou";
  const waitingOn = task.state === "waiting" ? task.waitingOn : null;
  if (isPerson(waitingOn, me)) return "needsYou";
  if (isPerson(task.owner, me)) {
    if (task.unreadDiscussion === true) return "needsYou";
    return waitingOn !== null && !task.late ? "waiting" : "needsYou";
  }
  if (task.alsoOn?.some((who) => isPerson(who, me)))
    return task.late || task.unreadDiscussion === true ? "needsYou" : "waiting";
  if (task.askedBy === me || isPerson(task.givenBy, me))
    return task.late || task.unreadDiscussion === true ? "needsYou" : "waiting";
  return "rest";
}

/** How far ahead a dated task of the reader's still counts in Needs you. */
const AVALON_WORK_SOON_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * A Needs you task drawn outside its count: one the reader holds that nothing asks of them yet
 * and isn't late, undated or due past the coming week. A card, a suggestion to keep, a wait on
 * them, a hand-back still open, a nudge today and anything late always count.
 */
export function avalonWorkMoveUnder(
  task: AvalonWorkMoveFacts & { readonly dueMs: number | null },
  reader: { readonly personId: AvalonPersonId; readonly ownerLevel: boolean },
  at: number,
): AvalonWorkMoveUnder | null {
  if (task.card || task.late || avalonWorkMove(task, reader) !== "needsYou") return null;
  if (task.handedBackOpen === true || task.askedToday === true || task.unreadDiscussion === true)
    return null;
  if (!task.confirmed && reader.ownerLevel) return null;
  if (task.state === "waiting" && isPerson(task.waitingOn, reader.personId)) return null;
  if (!isPerson(task.owner, reader.personId)) return null;
  if (task.dueMs === null) return "noDate";
  return task.dueMs - at > AVALON_WORK_SOON_MS ? "comingUp" : null;
}
