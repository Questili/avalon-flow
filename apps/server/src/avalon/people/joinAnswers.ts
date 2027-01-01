// oxlint-disable effecttsgo/node-builtin-import -- synchronous hashing and constant-time comparison, as invites.
import * as NodeCrypto from "node:crypto";
import type {
  AvalonInviteAcceptRequest,
  AvalonInviteAcceptResult,
} from "@t3tools/contracts/avalonPeople";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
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

/**
 * Gives a join its first answer again when that answer was lost on the way: only to whoever sends
 * the link's secret with the joining device's own `attempt`, and never once a device has connected
 * with it. The link is still taken once, for one session. In memory, so no sign-in is written down.
 */
export function makeJoinAnswers() {
  const kept = new Map<
    string,
    {
      readonly attempt: Buffer;
      readonly answer: AvalonInviteAcceptResult;
      readonly until: number;
    }
  >();
  const turns = Semaphore.makeUnsafe(1);
  return <E, R>(
    input: AvalonInviteAcceptRequest,
    accept: Effect.Effect<AvalonInviteAcceptResult, E, R>,
  ) => {
    if (input.attempt === undefined) return accept;
    const attempt = digest(input.attempt);
    const link = digest(input.secret).toString("hex");
    return turns
      .withPermits(1)(
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          for (const [key, one] of kept) if (one.until <= now) kept.delete(key);
          const held = kept.get(link);
          if (held !== undefined && NodeCrypto.timingSafeEqual(held.attempt, attempt)) {
            if (yield* isUnused(held.answer.sessionId)) return held.answer;
            kept.delete(link);
          }
          const answer = yield* accept;
          if (kept.size >= MAX_KEPT) kept.delete(kept.keys().next().value!);
          kept.set(link, { attempt, answer, until: now + ASK_AGAIN_MS });
          return answer;
        }),
        // The connection may drop between taking the link and keeping its answer.
      )
      .pipe(Effect.uninterruptible);
  };
}
