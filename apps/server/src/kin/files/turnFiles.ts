import { KinChatError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { effectiveAudience, peopleBehind, SHARED_REFUSAL, turnChat } from "../lead/Audience.ts";
import type { Lead } from "../work/leadWork.ts";
import { KinFiles } from "./KinFiles.ts";
import type { FilesActor } from "./visibility.ts";

// Kept apart from `agentActor.ts`: outgoing mail reads Files for a turn, and must not load the
// agent's work module that `writeActor` needs (an import cycle through goals).
export const filesForTurn = Effect.fn("KinFiles.forTurn")(function* (
  lead: Pick<Lead, "orgId" | "agentId" | "wakeupId">,
) {
  const files = yield* KinFiles;
  const audience = yield* effectiveAudience(lead);
  const behind = yield* peopleBehind(lead);
  const people = [...new Set([...(behind?.readers ?? []), ...(behind?.askers ?? [])])];
  if (
    behind === undefined ||
    people.length === 0 ||
    (audience === "shared" && people.every((person) => behind.level.has(person)))
  )
    return yield* new KinChatError({ reason: "not_allowed", message: SHARED_REFUSAL });
  const chat = yield* turnChat(lead);
  const actor = {
    _tag: "agent",
    agentId: lead.agentId,
    people,
    wakeupId: lead.wakeupId,
    chatId: chat?.chatId,
  } satisfies FilesActor;
  return { files, actor };
});
