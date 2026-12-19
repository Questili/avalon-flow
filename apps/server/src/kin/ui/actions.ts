import {
  KinChatError,
  KinWorkUpdateInput,
  type KinOrgId,
  type KinUiAction,
  type KinUiCancelInput,
  type KinUiCell,
  type KinUiConfirmInput,
  type KinUiConfirmResult,
  type KinUiEditPayload,
  type KinUiProposal,
  type KinUiProposeInput,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import type { PersonIdentity } from "../chat/KinIdentity.ts";
import { ActionGateway, payloadHashOf, type GatewayAction } from "../operations/ActionGateway.ts";
import type { OperationCaller } from "../operations/Operations.ts";
import * as KinSpaces from "../spaces/KinSpaces.ts";
import { CodingAgentCall } from "../work/keyCall.ts";
import { KinRecords } from "../work/KinRecords.ts";
import * as Work from "../work/ownerWork.ts";
import { figureOf, notFound, readerOf, settled, type UiTarget } from "./bind.ts";
import { KIN_UI_EDITABLE_FIELDS } from "./compile.ts";

/** What a figure's change is recorded as; it runs as Work's own update with the person's rights. */
const KIN_UI_OPERATION = "kin_ui.edit";

const refused = (message: string) => new KinChatError({ reason: "not_allowed", message });
const invalid = (message: string) => new KinChatError({ reason: "invalid_state", message });
const stale = () =>
  invalid("This changed since you saw it, so nothing was changed. Look again and try once more.");
const decodeUpdate = Schema.decodeUnknownEffect(KinWorkUpdateInput);

/** Where a proposal belongs: one person's tap on one figure of one message. */
const scopeOf = (payload: KinUiEditPayload) =>
  `kin-ui:${payload.chatId}:${payload.messageId}:${payload.figureId}:${payload.personId}:${payload.clientRequestId}`;
const scopePrefix = (target: UiTarget, personId: string) =>
  `kin-ui:${target.chatId}:${target.messageId}:${target.figureId}:${personId}:`;

/** Only a person on their own screen: never a coding agent's key or an agent's turn. */
const humanOnly = Effect.fn("KinUi.humanOnly")(function* () {
  if ((yield* CodingAgentCall) !== undefined)
    return yield* refused("A coding agent's key can't change records from a chat figure.");
});

const callerOf = (
  person: PersonIdentity,
  target: UiTarget,
  rpcTag: "kin.ui.propose" | "kin.ui.confirm" | "kin.ui.cancel",
  tapped: boolean,
): OperationCaller => ({
  orgId: target.orgId,
  actor: { kind: "person", personId: person.personId },
  via: "rpc",
  chatId: target.chatId,
  rpcTag,
  ...(tapped ? { tappedBy: person.personId } : {}),
});

const update = Effect.fn("KinUi.update")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: KinOrgId,
  payload: KinUiEditPayload,
) {
  const record = yield* (yield* KinRecords).get(orgId, payload.key);
  if (record === undefined || record.registerId !== "work") return yield* notFound();
  if (record.rev !== payload.rev) return yield* stale();
  const asked = yield* decodeUpdate({
    orgId,
    key: payload.key,
    rev: payload.rev,
    ...Object.fromEntries(payload.values.map((one) => [one.field, one.value])),
  }).pipe(Effect.mapError(() => invalid("A value doesn't fit this task.")));
  const row = yield* Work.update(people, asked);
  return { key: row.key as string, rev: row.rev };
});

/**
 * The governed write: Work's own update of a task, under the person's rights, after its record
 * is read again in the operation's transaction. `Operations.run` wraps it once, in the gateway.
 */
const editAction = (people: ReadonlyArray<PersonIdentity>, orgId: KinOrgId) =>
  ({
    name: "work.update",
    operation: KIN_UI_OPERATION,
    scopeOf,
    targetOf: (payload) => payload.key,
    // A figure's change always waits for its person's own Confirm.
    forceHold: () => true,
    execute: (payload) => update(people, orgId, payload),
  }) satisfies GatewayAction<
    KinUiEditPayload,
    Effect.Success<ReturnType<typeof update>>,
    Effect.Error<ReturnType<typeof update>>,
    Effect.Services<ReturnType<typeof update>>
  >;

/** A value for one editable field, as Work takes it; a task is dropped only on its own page. */
const valueProblem = (field: string, value: KinUiCell): string | null => {
  if (!KIN_UI_EDITABLE_FIELDS.has(field)) return `A figure doesn't change ${field}.`;
  if (typeof value !== "string") return `${field} takes words.`;
  if (field === "title" && value.trim() === "") return "A task needs a name.";
  if (field === "state" && value === "dropped") return "Drop a task from its own page.";
  return null;
};

/** The action a form or button carries, if it proposes a change to a Space row. */
const editOf = Effect.fn("KinUi.editOf")(function* (target: UiTarget, actionId: string) {
  const compiled = yield* figureOf(target);
  const found = compiled.actions.get(actionId);
  if (found === undefined) return yield* notFound();
  const action: KinUiAction = found.action;
  if (action.kind !== "spaceEdit")
    return yield* invalid("That button sends your words as a message, not a change.");
  const dataset = compiled.program.data.find((one) => one.id === action.data);
  if (dataset === undefined || dataset.source !== "space") return yield* notFound();
  return { action, dataset };
});

/** The row as this viewer may see it now, limited to displayed rows at proposal time. */
const visibleRow = Effect.fn("KinUi.visibleRow")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: KinOrgId,
  dataset: { readonly space: string; readonly part: string; readonly limit: number },
  key: string,
  phase: "propose" | "confirm",
) {
  const part = { orgId, space: dataset.space, part: dataset.part };
  const read =
    phase === "confirm"
      ? yield* KinSpaces.partRows(
          people,
          part,
          yield* KinSpaces.viewerFor(people, orgId),
          key,
        ).pipe(Effect.option)
      : yield* KinSpaces.rows(people, { ...part, limit: dataset.limit }).pipe(Effect.option);
  const row = read._tag === "Some" ? read.value?.rows.find((one) => one.key === key) : undefined;
  if (row === undefined) return yield* notFound();
  if (!row.can.edit) return yield* refused("You can't change this one.");
  return row;
});

const cellOf = (value: unknown): KinUiCell =>
  typeof value === "string" || typeof value === "number" || typeof value === "boolean"
    ? value
    : null;

/** The held proposal behind `opId`, if this person made it for this figure. */
const ownProposal = Effect.fn("KinUi.ownProposal")(function* (
  target: UiTarget,
  personId: string,
  opId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{
    scope: string | null;
  }>`SELECT json_extract(args_json, '$.scopeId') AS scope FROM kin_operations
    WHERE org_id = ${target.orgId} AND op_id = ${opId} AND operation = ${KIN_UI_OPERATION}
      AND actor_kind = 'person' AND actor_id = ${personId}`.pipe(
    Effect.mapError(toPersistenceSqlError("KinUi.ownProposal")),
  );
  if (row?.scope == null || !row.scope.startsWith(scopePrefix(target, personId)))
    return yield* notFound();
});

/**
 * A person's tap on a figure's change: checked against what they may see and change now, sealed
 * by the gateway and held for their own Confirm. Nothing is written to the record here.
 */
export const propose = Effect.fn("KinUi.propose")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: KinUiProposeInput,
) {
  yield* humanOnly();
  const target: UiTarget = input;
  const { person } = yield* readerOf(people, target);
  const { action, dataset } = yield* editOf(target, input.actionId);
  const wanted = new Set(action.fields.map((one) => one.field));
  const given = new Map(input.values.map((one) => [one.field, one.value]));
  if (given.size !== input.values.length || given.size !== wanted.size)
    return yield* invalid("Send a value for each field the form changes, once.");
  for (const [field, value] of given) {
    if (!wanted.has(field)) return yield* invalid(`This form doesn't change ${field}.`);
    const problem = valueProblem(field, value);
    if (problem !== null) return yield* invalid(problem);
  }
  const row = yield* visibleRow(people, input.orgId, dataset, input.selection, "propose");
  if (row.rev !== input.revision) return yield* stale();
  const values = action.fields.map((one) => ({ field: one.field, value: given.get(one.field)! }));
  const payload: KinUiEditPayload = {
    v: 1,
    figureId: input.figureId,
    actionId: input.actionId,
    personId: person.personId,
    chatId: input.chatId,
    messageId: input.messageId,
    clientRequestId: input.clientRequestId,
    key: row.key,
    rev: row.rev,
    values,
  };
  const payloadHash = yield* payloadHashOf(payload);
  const review = {
    payload,
    payloadHash,
    record: typeof row.values.title === "string" ? row.values.title : row.key,
    changes: values.map((one) => ({
      field: one.field,
      before: cellOf(row.values[one.field]),
      after: one.value,
    })),
  };
  // The same tap again finds its own proposal, while what it would do is unchanged.
  const sql = yield* SqlClient.SqlClient;
  const [earlier] = yield* sql<{ opId: string }>`SELECT op_id AS "opId" FROM kin_operations
    WHERE org_id = ${input.orgId} AND operation = ${KIN_UI_OPERATION} AND status = 'held'
      AND tapped_by IS NULL AND actor_kind = 'person' AND actor_id = ${person.personId}
      AND json_extract(args_json, '$.scopeId') = ${scopeOf(payload)}
      AND json_extract(args_json, '$.payloadHash') = ${payloadHash}
    ORDER BY at DESC LIMIT 1`.pipe(Effect.mapError(toPersistenceSqlError("KinUi.propose")));
  if (earlier !== undefined) return { opId: earlier.opId, ...review } satisfies KinUiProposal;
  const outcome = yield* (yield* ActionGateway).propose(
    callerOf(person, target, "kin.ui.propose", false),
    editAction(people, input.orgId),
    payload,
  );
  if (outcome._tag !== "held") return yield* invalid("That change wasn't held for your Confirm.");
  return { opId: outcome.opId, ...review } satisfies KinUiProposal;
}, settled);

/**
 * The proposer's own Confirm: the same person, figure, message and payload they were shown, on
 * a row they may still see and change at the revision they saw. Runs at most once.
 */
export const confirm = Effect.fn("KinUi.confirm")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: KinUiConfirmInput,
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
  yield* ownProposal(target, person.personId, input.opId);
  const { action, dataset } = yield* editOf(target, payload.actionId);
  const fields = action.fields.map((one) => one.field);
  if (
    fields.length !== payload.values.length ||
    payload.values.some((one, index) => one.field !== fields[index])
  )
    return yield* invalid("This form changed since you saw it, so nothing was changed.");
  const row = yield* visibleRow(people, input.orgId, dataset, payload.key, "confirm");
  if (row.rev !== payload.rev) return yield* stale();
  const outcome = yield* (yield* ActionGateway).confirm(
    callerOf(person, target, "kin.ui.confirm", true),
    editAction(people, input.orgId),
    { opId: input.opId, payload, expectedPayloadHash: input.expectedPayloadHash },
  );
  switch (outcome._tag) {
    case "done":
      return {
        _tag: "done",
        opId: outcome.opId,
        key: outcome.value.key,
        rev: outcome.value.rev,
      } satisfies KinUiConfirmResult;
    case "settled":
      return {
        _tag: "settled",
        opId: outcome.opId,
        status: outcome.status,
      } satisfies KinUiConfirmResult;
    case "pending":
      return { _tag: "pending", opId: outcome.opId } satisfies KinUiConfirmResult;
  }
}, settled);

/** The proposer's own Cancel: their held proposal on this figure ends, and never runs. */
export const cancel = Effect.fn("KinUi.cancel")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: KinUiCancelInput,
) {
  yield* humanOnly();
  const target: UiTarget = input;
  const { person } = yield* readerOf(people, target);
  yield* ownProposal(target, person.personId, input.opId);
  yield* (yield* ActionGateway).cancel(
    callerOf(person, target, "kin.ui.cancel", true),
    editAction(people, input.orgId),
    { opId: input.opId },
  );
}, settled);
