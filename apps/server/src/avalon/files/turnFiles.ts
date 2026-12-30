import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";

import { effectiveAudience, peopleBehind, SHARED_REFUSAL, turnChat } from "../lead/Audience.ts";
import type { Lead } from "../work/leadWork.ts";
import { AvalonFiles } from "./AvalonFiles.ts";
import type { FilesActor } from "./visibility.ts";

// Kept apart from `agentActor.ts`: outgoing mail reads Files for a turn, and must not load the
// agent's work module that `writeActor` needs (an import cycle through goals).
export const filesForTurn = Effect.fn("AvalonFiles.forTurn")(function* (
  lead: Pick<Lead, "orgId" | "agentId" | "wakeupId">,
) {
  const files = yield* AvalonFiles;
  const audience = yield* effectiveAudience(lead);
  const behind = yield* peopleBehind(lead);
  const people = [...new Set([...(behind?.readers ?? []), ...(behind?.askers ?? [])])];
  if (
    behind === undefined ||
    people.length === 0 ||
    (audience === "shared" && people.every((person) => behind.level.has(person)))
  )
    return yield* new AvalonChatError({ reason: "not_allowed", message: SHARED_REFUSAL });
  const chat = yield* turnChat(lead);
  const actor = {
    _tag: "agent",
    agentId: lead.agentId,
    people,
    wakeupId: lead.wakeupId,
    chatId: chat?.chatId,
  } satisfies FilesActor;
  return { files, actor, audience };
});
