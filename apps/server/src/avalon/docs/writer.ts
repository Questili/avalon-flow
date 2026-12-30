import type { AvalonAgentId, AvalonChatId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { type AvalonRecordChangeVia, AvalonRecordId } from "@t3tools/contracts/avalonWork";

import { shortHash } from "../shortHash.ts";

/** Who writes a doc and how: an agent in its turn, a person from their own app, or the company's own setup. */
export type Writer = {
  readonly actor:
    | { readonly _tag: "agent"; readonly agentId: AvalonAgentId }
    | { readonly _tag: "person"; readonly personId: AvalonPersonId }
    | { readonly _tag: "system" };
  readonly via: AvalonRecordChangeVia;
  /** An agent's own turn; on a person's write, the turn whose confirmed ask is carried out. */
  readonly wakeupId?: string;
  readonly chatId?: AvalonChatId;
  /** The person who asked for this, from stored rows. */
  readonly askedBy?: AvalonPersonId | null;
  /** A teammate from their own app: `docGuard` decides the write inside its transaction. */
  readonly teammate?: boolean;
  /** Shared with the team when made. */
  readonly teamShared?: boolean;
  /** The holder whose doc head start this turn is (`docHeadStart`): its one new doc is theirs. */
  readonly headStartFor?: AvalonPersonId;
  /** A draft filed to go up from its card (`doc_create` with draft): `draftDoc` decides its label. */
  readonly draftCard?: true;
  /** An agent's turn others read: `docViewGuard` decides the write inside its transaction. */
  // oxlint-disable-next-line t3code/avalon-viewer-scoped-reads -- a write's guard, not a read; absent is an owner-level writer.
  readonly view?: {
    readonly people: ReadonlyArray<AvalonPersonId>;
    readonly askers: ReadonlyArray<AvalonPersonId>;
  };
  /** The cards a person's tap settles itself: closing the doc leaves them to the tap. */
  readonly answering?: ReadonlyArray<string>;
  /** An agent's write with no turn of its own, made from what one read: that turn's stamp. */
  readonly outside?: string;
  /**
   * An agent's write: the last moment a person addressed its turn (`addressedAt`). It changes no
   * field a person changed at or after then, bar the trigger's own changes (`woke`, by seq) and,
   * when a tap set it, what that tap wrote as `tappedBy` in its own moment.
   */
  readonly since?: {
    readonly at: number;
    readonly woke: ReadonlyArray<number>;
    readonly tappedBy?: AvalonPersonId;
  };
};

export const recordIdFor = (orgId: string, originKey: string) =>
  AvalonRecordId.make(`rec_${shortHash(`${orgId.length}:${orgId}${originKey}`, 24)}`);
