import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { scopesOver } from "./AvalonScopes.ts";

/**
 * Keeps who opens the docs, folders and task chats filed under records as the Spaces say, for what
 * the write itself can't settle: a new definition, a rule that reads a record further away, and one
 * that reads today's date.
 */
export const followSpaces = Effect.fn("AvalonScopes.followSpaces")(function* (orgId: AvalonOrgId) {
  const scopes = scopesOver(yield* SqlClient.SqlClient);
  const store = yield* spaceStore();
  const { seq } = yield* store.company(orgId);
  yield* store.changes(orgId, seq ?? 0).pipe(
    Stream.merge(Stream.fromSchedule(Schedule.spaced("15 minutes"))),
    // While one pass runs, any number of changes ask for one more.
    Stream.buffer({ capacity: 1, strategy: "sliding" }),
    Stream.runForEach(() =>
      scopes
        .followRecords(orgId)
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Avalon could not follow who opens records", Cause.pretty(cause)),
          ),
        ),
    ),
  );
});
