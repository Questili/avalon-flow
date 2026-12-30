import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";

import { companyWorkWithTask } from "./AgentSession.ts";
import { helperLeadThread, isHelperTurn } from "./helperTurn.ts";

/**
 * Whether a thread is a research helper (a task its lead's turn handed out after starting
 * helpers) and, while that turn still runs with its batch open, the lead thread it reads for.
 * A lookup that fails answers "a helper with nothing live", the strictest.
 */
export const helperOfThread = Effect.fn("AvalonResearchHelpers.helperOfThread")(
  function* (threadId: ThreadId) {
    const { work, turn } = yield* companyWorkWithTask(threadId);
    if (work !== "task" || turn === undefined) return undefined;
    if (!(yield* isHelperTurn(turn))) return undefined;
    return { turn, leadThread: yield* helperLeadThread(turn) };
  },
  Effect.catchCause((cause) =>
    Effect.logWarning("Avalon couldn't tell whether a thread is a research helper", { cause }).pipe(
      Effect.as({ turn: undefined, leadThread: undefined }),
    ),
  ),
);
