import {
  AvalonChatError,
  type AvalonUiCancelInput,
  type AvalonUiConfirmInput,
  type AvalonUiConfirmResult,
  type AvalonUiEditPayload,
  type AvalonUiProposal,
  type AvalonUiProposeInput,
  STORED_ID,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { ActionGateway, payloadHashOf, type GatewayAction } from "../operations/ActionGateway.ts";
import type { OperationCaller } from "../operations/Operations.ts";
import { CodingAgentCall } from "../work/keyCall.ts";
import { notFound, readerOf, settled, type UiTarget } from "./bind.ts";
import { prepareWrite, stale } from "./spaceWrite.ts";

/** Figure writes share the same review, scope and cancellation path. */
const AVALON_UI_OPERATION = "avalon_ui.edit";
const CREATE = "avalon_ui.create";
type Operation = typeof AVALON_UI_OPERATION | typeof CREATE;

const refused = (message: string) => new AvalonChatError({ reason: "not_allowed", message });
const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });

/** Where a proposal belongs: one person's tap on one figure of one message. */
const scopeOf = (payload: AvalonUiEditPayload) =>
  `${STORED_ID.ui}${payload.chatId}:${payload.messageId}:${payload.figureId}:${payload.personId}:${payload.clientRequestId}`;
const scopePrefix = (target: UiTarget, personId: string) =>
  `${STORED_ID.ui}${target.chatId}:${target.messageId}:${target.figureId}:${personId}:`;

/** Only a person on their own screen: never a coding agent's key or an agent's turn. */
const humanOnly = Effect.fn("AvalonUi.humanOnly")(function* () {
  if ((yield* CodingAgentCall) !== undefined)
    return yield* refused("A coding agent's key can't change records from a chat figure.");
});

const callerOf = (
  person: PersonIdentity,
  target: UiTarget,
  rpcTag: "avalon.ui.propose" | "avalon.ui.confirm" | "avalon.ui.cancel",
  tapped: boolean,
): OperationCaller => ({
  orgId: target.orgId,
  actor: { kind: "person", personId: person.personId },
  via: "rpc",
  chatId: target.chatId,
  rpcTag,
  ...(tapped ? { tappedBy: person.personId } : {}),
});

const execute = Effect.fn("AvalonUi.execute")(function* (
  people: ReadonlyArray<PersonIdentity>,
  target: UiTarget,
  payload: AvalonUiEditPayload,
) {
  const prepared = yield* prepareWrite(people, target, payload, "confirm");
  if (prepared.schemaHash !== payload.schemaHash) return yield* stale();
  const row = yield* prepared.write;
  return { key: row.key, rev: row.rev };
});

const writeAction = (
  people: ReadonlyArray<PersonIdentity>,
  target: UiTarget,
  operation: Operation,
) =>
  ({
    name: operation === CREATE ? "record.add" : "record.edit",
    operation,
    scopeOf,
    targetOf: (payload) => payload.key,
    forceHold: () => true,
    execute: (payload) => execute(people, target, payload),
  }) satisfies GatewayAction<
    AvalonUiEditPayload,
    Effect.Success<ReturnType<typeof execute>>,
    Effect.Error<ReturnType<typeof execute>>,
    Effect.Services<ReturnType<typeof execute>>
  >;

/** The held proposal behind `opId`, if this person made it for this figure. */
const ownProposal = Effect.fn("AvalonUi.ownProposal")(function* (
  target: UiTarget,
  personId: string,
  opId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{
    scope: string | null;
    operation: Operation;
  }>`SELECT operation, json_extract(args_json, '$.scopeId') AS scope FROM avalon_operations
    WHERE org_id = ${target.orgId} AND op_id = ${opId} AND operation IN (${AVALON_UI_OPERATION}, ${CREATE})
      AND actor_kind = 'person' AND actor_id = ${personId}`.pipe(
    Effect.mapError(toPersistenceSqlError("AvalonUi.ownProposal")),
  );
  if (row?.scope == null || !row.scope.startsWith(scopePrefix(target, personId)))
    return yield* notFound();
  return row.operation;
});

/**
 * A person's tap on a figure's change: checked against what they may see and change now, sealed
 * by the gateway and held for their own Confirm. Nothing is written to the record here.
 */
export const propose = Effect.fn("AvalonUi.propose")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonUiProposeInput,
) {
  yield* humanOnly();
  const target: UiTarget = input;
  const { person, schemaHash, record, changes, ordered, creating } = yield* prepareWrite(
    people,
    target,
    {
      ...input,
      key: input.selection,
      rev: input.revision,
    },
    "propose",
  );
  const operation = creating ? CREATE : AVALON_UI_OPERATION;
  const payload: AvalonUiEditPayload = {
    schemaHash,
    v: 1,
    figureId: input.figureId,
    actionId: input.actionId,
    personId: person.personId,
    chatId: input.chatId,
    messageId: input.messageId,
    clientRequestId: input.clientRequestId,
    key: input.selection,
    rev: input.revision,
    values: ordered,
  };
  const payloadHash = yield* payloadHashOf(payload);
  const review = { payload, payloadHash, record, changes };
  // The same tap again finds its own proposal, while what it would do is unchanged.
  const sql = yield* SqlClient.SqlClient;
  const [earlier] = yield* sql<{ opId: string }>`SELECT op_id AS "opId" FROM avalon_operations
    WHERE org_id = ${input.orgId} AND operation = ${operation} AND status = 'held'
      AND tapped_by IS NULL AND actor_kind = 'person' AND actor_id = ${person.personId}
      AND json_extract(args_json, '$.scopeId') = ${scopeOf(payload)}
      AND json_extract(args_json, '$.payloadHash') = ${payloadHash}
    ORDER BY at DESC LIMIT 1`.pipe(Effect.mapError(toPersistenceSqlError("AvalonUi.propose")));
  if (earlier !== undefined) return { opId: earlier.opId, ...review } satisfies AvalonUiProposal;
  const outcome = yield* (yield* ActionGateway).propose(
    callerOf(person, target, "avalon.ui.propose", false),
    writeAction(people, target, operation),
    payload,
  );
  if (outcome._tag !== "held") return yield* invalid("That change wasn't held for your Confirm.");
  return { opId: outcome.opId, ...review } satisfies AvalonUiProposal;
}, settled);

/**
 * The proposer's own Confirm: the same person, figure, message and payload they were shown, on
 * a row they may still see and change at the revision they saw. Runs at most once.
 */
export const confirm = Effect.fn("AvalonUi.confirm")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonUiConfirmInput,
) {
  yield* humanOnly();
  const target: UiTarget = input;
  const { person } = yield* readerOf(people, target);
  const { payload } = input;
  if (
    payload.personId !== person.personId ||
    payload.figureId !== input.figureId ||
    payload.chatId !== input.chatId ||
    payload.messageId !== input.messageId
  )
    return yield* refused("Only the person who asked for this change can confirm it, here.");
  const operation = yield* ownProposal(target, person.personId, input.opId);
  const outcome = yield* (yield* ActionGateway).confirm(
    callerOf(person, target, "avalon.ui.confirm", true),
    writeAction(people, target, operation),
    { opId: input.opId, payload, expectedPayloadHash: input.expectedPayloadHash },
  );
  switch (outcome._tag) {
    case "done":
      return {
        _tag: "done",
        opId: outcome.opId,
        key: outcome.value.key,
        rev: outcome.value.rev,
      } satisfies AvalonUiConfirmResult;
    case "settled":
      return {
        _tag: "settled",
        opId: outcome.opId,
        status: outcome.status,
      } satisfies AvalonUiConfirmResult;
    case "pending":
      return { _tag: "pending", opId: outcome.opId } satisfies AvalonUiConfirmResult;
  }
}, settled);

/** The proposer's own Cancel: their held proposal on this figure ends, and never runs. */
export const cancel = Effect.fn("AvalonUi.cancel")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonUiCancelInput,
) {
  yield* humanOnly();
  const target: UiTarget = input;
  const { person } = yield* readerOf(people, target);
  const operation = yield* ownProposal(target, person.personId, input.opId);
  yield* (yield* ActionGateway).cancel(
    callerOf(person, target, "avalon.ui.cancel", true),
    writeAction(people, target, operation),
    { opId: input.opId },
  );
}, settled);
