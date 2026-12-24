import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

/**
 * A question long SQL asks as it goes: `avalon_go_on(row.rid)`. node:sqlite can't interrupt a
 * statement, and ending its worker waits for the statement too, so only a call back into JS ends
 * one. Put it in a subquery's WHERE with the outer row's rid: it is deterministic and reads nothing
 * of the inner rows, so SQLite asks once for each outer row, which costs nothing that can be measured.
 */
export const GO_ON = "avalon_go_on";

/** For a connection nobody can stop, such as the writer's own. */
export const goesOn = (_rid: unknown) => 1;

/** In a worker's source: `running` holds the flags of the request it is on, or nothing on a writer. */
export const goOnSource = `(_rid) => {
    if (running !== undefined && Atomics.load(running, 1)) throw new Error("read stopped");
    return 1;
  }`;

/** How long a stopped read may take to end by itself before its worker is replaced. */
const STOP_GRACE = Duration.millis(250);

/**
 * Tells a reader to stop read `id`, and holds its place until it has, so the next read never queues
 * behind it. One that doesn't end in time loses its worker, which runs on beside the new one until
 * SQLite lets go; `replace` says false while an earlier one still does.
 */
export const letGo = <
  Read extends { readonly received: Int32Array; readonly resume: (reply: never) => void },
>(
  pending: Map<number, Read>,
  id: number,
  replace: () => boolean,
): Effect.Effect<void> =>
  Effect.suspend(() => {
    const read = pending.get(id);
    if (read === undefined) return Effect.void;
    Atomics.store(read.received, 1, 1);
    const ended = Effect.callback<void>((done) => {
      if (!pending.has(id)) return done(Effect.void);
      pending.set(id, { ...read, resume: () => done(Effect.void) });
    });
    return Effect.flatMap(Effect.timeoutOption(ended, STOP_GRACE), (inTime) =>
      Option.isSome(inTime) || replace() ? Effect.void : ended,
    );
  });
