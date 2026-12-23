import { AvalonChatError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

export const offsetOf = (cursor: string | undefined) => {
  if (cursor === undefined) return Effect.succeed(0);
  const at = Number(cursor);
  return Number.isSafeInteger(at) && at > 0 && String(at) === cursor
    ? Effect.succeed(at)
    : Effect.fail(
        new AvalonChatError({
          reason: "invalid_state",
          message: "Use next from the preceding page.",
        }),
      );
};

export const pageAt = <A>(rows: ReadonlyArray<A>, at: number, limit: number) => {
  const more = rows.length > at + limit;
  return { rows: rows.slice(at, at + limit), more, next: more ? String(at + limit) : null };
};

export const nextAt = (at: number, shown: number, total: number | undefined) =>
  shown > 0 && total !== undefined && at + shown < total ? String(at + shown) : null;
