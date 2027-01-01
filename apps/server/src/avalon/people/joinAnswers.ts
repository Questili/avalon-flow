// oxlint-disable effecttsgo/node-builtin-import -- synchronous hashing and constant-time comparison, as invites.
import * as NodeCrypto from "node:crypto";
import type {
  AvalonInviteAcceptRequest,
  AvalonInviteAcceptResult,
} from "@t3tools/contracts/avalonPeople";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";

/** How long a device may ask again for an answer that never reached it. */
const ASK_AGAIN_MS = 10 * 60_000;
const MAX_KEPT = 256;

const digest = (text: string) => NodeCrypto.createHash("sha256").update(text).digest();

/** Whether the answer's session is live and no device has connected with it. */
const isUnused = Effect.fn("AvalonPeople.joinUnused")(function* (sessionId: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM auth_sessions WHERE session_id = ${sessionId}
    AND revoked_at IS NULL AND last_connected_at IS NULL`;
  return rows.length > 0;
});

interface KeptJoin {
  readonly attempt: Buffer;
  readonly answer: AvalonInviteAcceptResult;
  readonly until: number;
}

/**
 * Gives a join its first answer again when that answer was lost on the way: only to whoever sends
 * the link's secret with the joining device's own `attempt`, and never once a device has connected
 * with it. The link is still taken once, for one session. In memory, so no sign-in is written down,
 * and dropped once its time is up; `scope` ends that wait with the server.
 */
export const makeJoinAnswers = Effect.fn("AvalonPeople.makeJoinAnswers")(function* (
  scope: Scope.Scope,
  kept = new Map<string, KeptJoin>(),
) {
  const links = yield* KeyedLock.make<string>();
  return <E, R>(
    input: AvalonInviteAcceptRequest,
    accept: Effect.Effect<AvalonInviteAcceptResult, E, R>,
  ) => {
    if (input.attempt === undefined) return accept;
    const attempt = digest(input.attempt);
    const link = digest(input.secret).toString("hex");
    return links
      .withLock(
        link,
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          const held = kept.get(link);
          // The timer below runs late on a computer that slept, so the time is checked here too.
          if (
            held !== undefined &&
            now < held.until &&
            NodeCrypto.timingSafeEqual(held.attempt, attempt)
          ) {
            if (yield* isUnused(held.answer.sessionId)) return held.answer;
            kept.delete(link);
          }
          const answer = yield* accept;
          if (kept.size >= MAX_KEPT) kept.delete(kept.keys().next().value!);
          const mine = { attempt, answer, until: now + ASK_AGAIN_MS };
          kept.set(link, mine);
          yield* Effect.sleep(ASK_AGAIN_MS).pipe(
            Effect.andThen(
              Effect.sync(() => {
                if (kept.get(link) === mine) kept.delete(link);
              }),
            ),
            Effect.forkIn(scope),
          );
          return answer;
        }),
        // The connection may drop between taking the link and keeping its answer.
      )
      .pipe(Effect.uninterruptible);
  };
});
