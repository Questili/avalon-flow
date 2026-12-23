import { AvalonChatError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { keySentClientId } from "../chat/keySent.ts";
import { sha256Hex } from "../shortHash.ts";
import { CodingAgentCall } from "../work/keyCall.ts";
import { workFailure } from "../work/recordRows.ts";
import { holderOf, type LiveTasksKey, type TasksKeyHolder } from "./TasksKeys.ts";

const gone = new AvalonChatError({
  reason: "not_allowed",
  message: "A live Avalon Flow coding agent key is required.",
});

export const personOf = (holder: TasksKeyHolder): PersonIdentity => ({
  _tag: "person",
  orgId: holder.orgId,
  personId: holder.personId,
});

export const peopleOf = (holder: TasksKeyHolder): ReadonlyArray<PersonIdentity> => [
  personOf(holder),
];

/** Verifies this key is still live and belongs to this person in the database right now. */
export const verifyLiveKey = Effect.fn("AvalonTasksKey.verifyLiveKey")(function* (
  holder: TasksKeyHolder,
) {
  const live = yield* holderOf(holder.sessionId).pipe(workFailure);
  if (
    Option.isNone(live) ||
    live.value.orgId !== holder.orgId ||
    live.value.personId !== holder.personId
  )
    return yield* gone;
  return live.value;
});

/** Runs `run` inside a transaction after re-checking that the key is still live. */
export const keyed = Effect.fn("AvalonTasksKey.keyed")(function* <
  A,
  E extends { readonly _tag: string },
  R,
>(
  holder: TasksKeyHolder,
  run: (people: ReadonlyArray<PersonIdentity>, live: LiveTasksKey) => Effect.Effect<A, E, R>,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* verifyLiveKey(holder).pipe(
    Effect.flatMap((live) => run(peopleOf(holder), live)),
    sql.withTransaction,
    workFailure,
    Effect.provideService(CodingAgentCall, holder.sessionId),
  );
});

const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value !== "object" || value === null) return value;
  return Object.entries(value)
    .filter(([, held]) => held !== undefined)
    .toSorted(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, held]) => [key, canonical(held)]);
};

export const payloadHash = (value: unknown) => sha256Hex(JSON.stringify(canonical(value)));

/** The same request from the same key gets the same id so a retry makes nothing new. */
export const requestIdOf = (holder: TasksKeyHolder, kind: string, request: object) =>
  keySentClientId(holder.sessionId, `${kind}:${payloadHash(request).slice(0, 40)}`);
