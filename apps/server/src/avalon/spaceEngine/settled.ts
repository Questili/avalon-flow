import { AvalonChatError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

export const isChatError = Schema.is(AvalonChatError);
const SQLITE_FULL = 13;

/** A full disk, under whatever wrapped what SQLite or the file system said. */
const isDiskFull = (error: unknown): boolean => {
  const seen = new Set<unknown>();
  for (let at = error; Predicate.isObject(at) && !seen.has(at); at = at.cause) {
    seen.add(at);
    if (typeof at.errcode === "number" && (at.errcode & 0xff) === SQLITE_FULL) return true;
    if (at.code === "ENOSPC") return true;
  }
  return false;
};
const FULL = new AvalonChatError({
  reason: "limit",
  message:
    "The computer Avalon Flow runs on is out of disk space, so nothing can be saved. Free some space there, then try again.",
});

/** What a person reads when something breaks underneath: never the database's own words. */
export const sayOf = (error: unknown, otherwise: string) => {
  if (isChatError(error)) return error;
  if (isDiskFull(error)) return FULL;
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
