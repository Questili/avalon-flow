import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { type AvalonCompanyKey, AvalonCompanyKeyNeeded } from "../../../people/companyKey.ts";
import type { CompanyWork } from "../../sessionPolicy.ts";

/**
 * The company's own key, held where every engine starts its work: an agent's turn, a task it hands
 * on, a helper, the nightly memory run. A session opened before the second person joined is asked
 * again at each turn. A person's own coding thread is theirs, on whatever account they like.
 */
export const onCompanyKey = (
  adapter: ProviderAdapter.ProviderAdapter["Service"],
  account: ProviderInstanceId,
  key: Option.Option<AvalonCompanyKey["Service"]>,
  workOf: (thread: ThreadId) => Effect.Effect<CompanyWork>,
): ProviderAdapter.ProviderAdapter["Service"] => {
  if (Option.isNone(key)) return adapter;
  const refused = Effect.fn("AvalonCompanyKeyGate.refused")(function* (thread: ThreadId) {
    const message = (yield* key.value.rule)(account);
    return message === undefined || (yield* workOf(thread)) === "none"
      ? undefined
      : new AvalonCompanyKeyNeeded({ message });
  });
  return {
    ...adapter,
    openSession: Effect.fn("AvalonCompanyKeyGate.openSession")(function* (input) {
      const cause = yield* refused(input.threadId);
      if (cause !== undefined)
        return yield* new ProviderAdapter.ProviderAdapterOpenSessionError({
          driver: adapter.driver,
          providerSessionId: input.providerSessionId,
          cause,
        });
      const session = yield* adapter.openSession(input);
      return {
        ...session,
        startTurn: Effect.fn("AvalonCompanyKeyGate.startTurn")(function* (turn) {
          const late = yield* refused(turn.threadId);
          if (late !== undefined)
            return yield* new ProviderAdapter.ProviderAdapterTurnStartError({
              driver: adapter.driver,
              threadId: turn.threadId,
              providerThreadId: turn.providerThread.id,
              runId: turn.runId,
              refusedBeforePrompt: true,
              cause: late,
            });
          return yield* session.startTurn(turn);
        }),
      };
    }),
  };
};
