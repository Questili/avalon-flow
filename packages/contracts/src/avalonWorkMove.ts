import type { AvalonPersonId } from "./avalonChat.ts";
import type { AvalonRecordState, AvalonWorkPrincipal } from "./avalonWork.ts";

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
