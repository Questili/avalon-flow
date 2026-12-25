import type { AvalonAgentId, AvalonOrgId } from "@t3tools/contracts";
import { AvalonChatId } from "@t3tools/contracts";
import { avalonRefsIn } from "@t3tools/shared/avalonMentions";
import * as Effect from "effect/Effect";

import { chatPeople } from "../files/chatFiles.ts";
import { turnReaders } from "../lead/Audience.ts";
import { LATER_TEAMMATE } from "./laterTeammate.ts";
import { agentRefs } from "./refNames.ts";

/** The turn an agent is told something in. */
export interface ToldTurn {
  readonly orgId: AvalonOrgId;
  readonly agentId?: AvalonAgentId | undefined;
  readonly wakeupId?: string | undefined;
}

/**
 * Stored words of an agent's (a question, its buttons, what a field held) as its turn may read them
 * now: with their ids for what everyone the turn is for may open, `a record` for the rest. They are
 * kept as they were asked, maybe for other people, so nothing hands them to a turn without this.
 * With no turn to go by, they read as for everyone in the chat it speaks in.
 */
export const turnWords = Effect.fn("AvalonTurnWords.read")(function* (
  turn: ToldTurn,
  chatId: string,
  texts: ReadonlyArray<string>,
) {
  if (!texts.some((text) => avalonRefsIn(text).length > 0)) return texts;
  const { orgId, agentId, wakeupId } = turn;
  const behind =
    agentId === undefined || wakeupId === undefined
      ? null
      : yield* turnReaders({ orgId, agentId, wakeupId });
  const people = behind ?? (yield* chatPeople(turn.orgId, AvalonChatId.make(chatId)));
  // Nobody known to read it is not everybody: then it reads as to a teammate with no access.
  return yield* agentRefs(turn.orgId, people.length === 0 ? [LATER_TEAMMATE] : people, texts);
});
