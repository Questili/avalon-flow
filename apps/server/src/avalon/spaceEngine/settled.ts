import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import { AVALON_READ_STOPPED } from "@t3tools/contracts/avalonEngine";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

export const isChatError = Schema.is(AvalonChatError);
const SQLITE_FULL = 13;
export const SQLITE_INTERRUPT = 9;

/** What SQLite or the file system said, under whatever wrapped it. */
const saidUnder = (error: unknown, is: (at: { readonly [key: string]: unknown }) => boolean) => {
  const seen = new Set<unknown>();
  for (let at = error; Predicate.isObject(at) && !seen.has(at); at = at.cause) {
    seen.add(at);
    if (is(at)) return true;
  }
  return false;
};
const saysCode = (at: { readonly [key: string]: unknown }, code: number) =>
  typeof at.errcode === "number" && (at.errcode & 0xff) === code;
const isDiskFull = (error: unknown) =>
  saidUnder(error, (at) => saysCode(at, SQLITE_FULL) || at.code === "ENOSPC");
/** Stopped at its limit (`store/readTurns.ts`), so whoever waited is told, and nobody else waits. */
export const isStopped = (error: unknown) =>
  saidUnder(error, (at) => saysCode(at, SQLITE_INTERRUPT));
const FULL = new AvalonChatError({
  reason: "limit",
  message:
    "The computer Avalon Flow runs on is out of disk space, so nothing can be saved. Free some space there, then try again.",
});

/** What a person reads when something breaks underneath: never the database's own words. */
export const sayOf = (error: unknown, otherwise: string) => {
  if (isChatError(error)) return error;
  if (isDiskFull(error)) return FULL;
  if (isStopped(error))
    return new AvalonChatError({ reason: "unavailable", message: AVALON_READ_STOPPED });
  return new AvalonChatError({ reason: "unavailable", message: otherwise });
};
export const NOT_LOADED = "This didn't load. Try again.";
export const NO_SPACES = "Spaces are unavailable right now.";

/**
 * Logs what broke as `what`, and passes on only what a person can use. A limit met deep inside plain
 * code is thrown, and is told like any other.
 */
export const settledAs =
  (what: string, otherwise = NOT_LOADED) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.catchDefect((defect) =>
        isChatError(defect) ? Effect.fail(defect) : Effect.die(defect),
      ),
      Effect.tapError((error) => {
        if (isChatError(error)) return Effect.void;
        const log = isDiskFull(error) ? Effect.logError : Effect.logWarning;
        return log(what, { error: String(error) });
      }),
      Effect.mapError((error) => sayOf(error, otherwise)),
    );
