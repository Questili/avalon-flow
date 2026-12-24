import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

/**
 * Long SQL asks this as it goes: node:sqlite can't interrupt a statement, but one that calls JS can be
 * ended there. Put it in a subquery that reads an outer row, with that row's rid: SQLite asks once a
 * row. One that reads none is worked out once, and asking would work it out again for each.
 */
export const GO_ON = "avalon_go_on";

/** For a connection nobody can stop, such as the writer's own. */
export const goesOn = (_rid: unknown) => 1;

/** In a worker's source: `running` holds the flags of the request it is on, or nothing on a writer. */
export const goOnSource = `(_rid) => {
    if (running !== undefined && Atomics.load(running, 1)) throw new Error("read stopped");
    return 1;
  }`;

const isStopped = ({ received }: { readonly received: Int32Array }) =>
  Atomics.load(received, 1) === 1;

/** How long a stopped read may take to end by itself before its worker is replaced. */
const STOP_GRACE = Duration.millis(250);

/**
 * Stops read `id` and holds its place until it has ended. One that doesn't in time loses its worker,
 * unless somebody still waits for another read on it, or (`replace` says false) an earlier one it lost
 * is still inside SQLite.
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
      Option.isSome(inTime) ||
      !pending.has(id) ||
      ([...pending.values()].every(isStopped) && replace())
        ? Effect.void
        : ended,
    );
  });
