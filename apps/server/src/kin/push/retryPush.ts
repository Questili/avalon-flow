import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

/** APNs answers these on a connection it is closing or can't serve; the next try opens another. */
export const isRetryablePushServerError = (status: number) => status === 500 || status === 503;

/** No answer (network, timeout), throttled, or the gateway's passing trouble: a later try may land. */
export const isTransientPushStatus = (status: number) =>
  status === 0 ||
  status === 429 ||
  status === 500 ||
  status === 502 ||
  status === 503 ||
  status === 504;

/**
 * Wraps each single try at a gateway, never the wait between tries: a sender holds a send slot only
 * while it talks to the gateway, so a send waiting to retry leaves its slot to one not yet tried.
 */
export type PushSlot = <A>(attempt: Effect.Effect<A>) => Effect.Effect<A>;
export const noSlot: PushSlot = (attempt) => attempt;

/** At most this many more tries after the first, waiting `PUSH_BACKOFF` between them. */
const PUSH_RETRIES = 2;
const PUSH_BACKOFF = [Duration.seconds(1), Duration.seconds(4)] as const;
/** A gateway's Retry-After is honoured up to this, so a send never holds its slot for long. */
const PUSH_RETRY_AFTER_MAX = Duration.seconds(10);

type Answer = { readonly status: number; readonly retryAfter?: Duration.Duration | undefined };

const wait = ({ retryAfter }: Answer, tried: number) =>
  retryAfter === undefined
    ? (PUSH_BACKOFF[tried] ?? PUSH_RETRY_AFTER_MAX)
    : Duration.min(retryAfter, PUSH_RETRY_AFTER_MAX);

/** `attempt` again while its answer is transient, at most `PUSH_RETRIES` more times. */
export const retryTransient = <A extends Answer>(attempt: Effect.Effect<A>, first: A) => {
  const again = (answer: A, tried: number): Effect.Effect<A> =>
    tried >= PUSH_RETRIES || !isTransientPushStatus(answer.status)
      ? Effect.succeed(answer)
      : Effect.sleep(wait(answer, tried)).pipe(
          Effect.andThen(attempt),
          Effect.flatMap((next) => again(next, tried + 1)),
        );
  return again(first, 0);
};

// Credential recovery runs only on a first answer that isn't transient; the two never chain.
export const retryPush = <A extends Answer>(
  attempt: Effect.Effect<A>,
  recover: (result: A) => Effect.Effect<A>,
) =>
  Effect.flatMap(attempt, (result) =>
    isTransientPushStatus(result.status) ? retryTransient(attempt, result) : recover(result),
  );

/** `Retry-After` in seconds; an HTTP date or anything else falls back to the backoff. */
export const retryAfterHeader = (value: string | undefined) => {
  const seconds = value === undefined || value.trim() === "" ? Number.NaN : Number(value);
  return Number.isFinite(seconds) && seconds >= 0 ? Duration.seconds(seconds) : undefined;
};
