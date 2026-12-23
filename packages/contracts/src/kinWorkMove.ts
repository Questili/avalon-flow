import type { KinPersonId } from "./kinChat.ts";
import type { KinRecordState, KinWorkPrincipal } from "./kinWork.ts";

/** What decides whose move an open task is, read the same from a list row or a record. */
export interface KinWorkMoveFacts {
  readonly state: KinRecordState;
  readonly owner: KinWorkPrincipal;
  readonly waitingOn: KinWorkPrincipal | null;
  readonly late: boolean;
  /** False while an agent only suggested it. */
  readonly confirmed: boolean;
  /** The person on record as asking for it, when one is. */
  readonly askedBy: KinPersonId | null;
  readonly givenBy: KinWorkPrincipal | null;
  /** A draft to send or a question about it waits on the reader in a chat they read. */
  readonly card: boolean;
  /** Handed back to its holder and not changed since (`kinWorkHandedBackOpen`). */
  readonly handedBackOpen?: boolean;
  /** Someone asked its holder where it stands today. */
  readonly askedToday?: boolean;
  /** People and agents on it besides its holder. */
  readonly alsoOn?: ReadonlyArray<KinWorkPrincipal>;
  /** Unread message from someone else in the task's linked discussion chat. */
  readonly unreadDiscussion?: boolean;
}
