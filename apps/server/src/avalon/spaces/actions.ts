import {
  AvalonChatError,
  AvalonWorkUpdateInput,
  type AvalonSpaceActionInput,
  type AvalonSpaceActionConfirm,
  type AvalonRegisterAction,
  type AvalonPersonId,
  type EnvironmentAuthorizationError,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { AvalonIdentity, PersonIdentity } from "../chat/AvalonIdentity.ts";
import { ActionGateway, payloadHashOf } from "../operations/ActionGateway.ts";
import type { OperationCaller } from "../operations/Operations.ts";
import { CodingAgentCall } from "../work/keyCall.ts";
import {
  conflict,
  executeEffects,
  needsConfirm,
  refused,
  renderSpawnTitle,
  spawnTarget,
} from "./actionEffects.ts";
import { actionNumberPreview } from "../gendocs/numbering.ts";
import { byKey } from "../work/recordRows.ts";
import { checkFields, numberingOf, RegisterActionKey, verifyRefs } from "../work/registers.ts";
import { teamGuard, type AvalonViewer } from "../work/teamView.ts";
import { resolveCustomRegister } from "./customRegisterSource.ts";
import { entryPatch } from "./entryPatch.ts";
import { registerFields } from "./spaceOpen.ts";
import { actionAvailable } from "./registerPolicy.ts";
import { baseRows } from "./workSources.ts";

const decodeUpdate = Schema.decodeEffect(AvalonWorkUpdateInput);
const operation = "avalon_space.action";
type ReadSpace = (
  people: readonly PersonIdentity[],
  input: AvalonSpaceActionInput,
) => Effect.Effect<
  AvalonViewer,
  AvalonChatError | EnvironmentAuthorizationError,
  SqlClient.SqlClient | AvalonIdentity
>;
type Payload = {
  personId: AvalonPersonId;
  input: AvalonSpaceActionInput;
  action: AvalonRegisterAction;
  registerRev: number;
  targetRev?: number;
};
const scopeOf = ({ personId, input }: Payload) =>
  JSON.stringify([personId, input.space, input.list, input.key, input.actionId]);
const callerOf = (person: PersonIdentity, tapped: boolean): OperationCaller => ({
  actor: { kind: "person", personId: person.personId },
  orgId: person.orgId,
  via: "rpc",
  rpcTag: "avalon.spaces.change",
  ...(tapped ? { tappedBy: person.personId } : {}),
});

const identify = Effect.fn("AvalonSpaces.identifyAction")(function* (
  read: ReadSpace,
  people: readonly PersonIdentity[],
  input: AvalonSpaceActionInput,
) {
  const { orgId, list, key, rev, actionId, space } = input;
  const person = people.find((p) => p.orgId === orgId);
  if (!person || (yield* CodingAgentCall) !== undefined) return yield* refused;
  const viewer = yield* read(people, input);
  const def = yield* resolveCustomRegister(orgId, viewer, list);
  const action = def?.actions?.find((a) => a.id === actionId);
  if (!def || !action) return yield* refused;
  const target = action.spawn ? yield* spawnTarget(orgId, viewer, def, action.spawn) : undefined;
  if (action.spawn && !target) return yield* refused;
  const payload: Payload = {
    personId: person.personId,
    input: {
      orgId,
      list,
      key,
      rev,
      space,
      actionId,
      ...(input.inputs && { inputs: input.inputs }),
    },
    action,
    registerRev: def.rev,
    ...(target && { targetRev: target.rev }),
  };
  return { person, payload, viewer, def, target };
});

const prepare = Effect.fn("AvalonSpaces.prepareAction")(function* (
  read: ReadSpace,
  people: readonly PersonIdentity[],
  input: AvalonSpaceActionInput,
) {
  const { orgId, key, list, rev } = input;
  const { person, payload, viewer, def, target } = yield* identify(read, people, input);
  const { action } = payload;
  const inputs = input.inputs ?? {};
  if (
    Object.keys(inputs).some(
      (name) =>
        !action.inputs?.some((i) => i.field === name) ||
        (typeof inputs[name] === "number" &&
          !def.fields.some((f) => f.key === name && f.type === "number")),
    ) ||
    action.inputs?.some(
      ({ field, required }) =>
        required &&
        (!Object.hasOwn(inputs, field) ||
          inputs[field] == null ||
          (typeof inputs[field] === "string" && !inputs[field].trim())),
    )
  )
    return yield* refused;
  const fields = yield* registerFields(orgId, viewer, list);
  if (!fields) return yield* refused;
  const [row] = (yield* baseRows(orgId, viewer, list, { offset: 0, limit: 0, openKey: key }, []))
    .rows;
  if (row && row.rev !== rev) return yield* conflict;
  if (!row || !(yield* actionAvailable(orgId, viewer, def, row, fields, action)))
    return yield* refused;
  const values = { ...action.patch, ...inputs };
  const patch =
    !Object.keys(values).length && (action.spawn || action.issueNumber)
      ? {}
      : yield* entryPatch(orgId, viewer, { _tag: "edit", list, key, rev, values }, fields, def);
  const problem = patch.fields && checkFields(def, patch.fields);
  if (problem) return yield* refused;
  if (patch.fields) yield* verifyRefs(orgId, def, patch.fields);
  const asked = yield* decodeUpdate({
    ...patch,
    orgId,
    key,
    rev,
  }).pipe(Effect.mapError(() => refused));
  if (viewer._tag === "people") {
    if (action.issueNumber && numberingOf(def)) return yield* refused;
    const record = yield* byKey(orgId, key);
    if (!record || record.registerId !== def.id || record.rev !== rev) return yield* conflict;
    yield* teamGuard(orgId, person.personId, { row: record, changes: true, input: patch }).pipe(
      Effect.provideService(RegisterActionKey, key),
    );
  }
  return { person, payload, asked, viewer, def, row, target };
});

const governed = (
  read: ReadSpace,
  people: readonly PersonIdentity[],
  action: AvalonRegisterAction,
) => ({
  name: "record.edit" as const,
  operation,
  scopeOf,
  targetOf: (p: Payload) => p.input.key,
  ...(needsConfirm(action) ? { forceHold: () => true } : {}),
  execute: Effect.fn("AvalonSpaces.executeAction")(function* (payload: Payload) {
    const fresh = yield* prepare(read, people, payload.input);
    const hash = yield* payloadHashOf(payload);
    if (hash !== (yield* payloadHashOf(fresh.payload))) return yield* conflict;
    return yield* executeEffects(
      people,
      fresh.viewer,
      fresh.def,
      fresh.row,
      fresh.asked,
      fresh.payload.action,
      fresh.target,
      hash,
    );
  }),
});

const own = Effect.fn("AvalonSpaces.ownAction")(function* (
  person: PersonIdentity,
  opId: string,
  hash?: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] =
    yield* sql`SELECT 1 FROM avalon_operations WHERE org_id=${person.orgId} AND op_id=${opId} AND operation=${operation} AND actor_kind='person' AND actor_id=${person.personId}
    ${hash ? sql`AND json_extract(args_json,'$.payloadHash')=${hash}` : sql``}`;
  if (!row) return yield* refused;
});

export const propose = Effect.fn("AvalonSpaces.proposeAction")(function* (
  read: ReadSpace,
  people: readonly PersonIdentity[],
  input: AvalonSpaceActionInput,
) {
  const { person, payload, row, target, def } = yield* prepare(read, people, input);
  const preview = payload.action.issueNumber
    ? yield* actionNumberPreview(input.orgId, def, payload.action.issueNumber.prefix)
    : undefined;
  const result = yield* (yield* ActionGateway).propose(
    callerOf(person, false),
    governed(read, people, payload.action),
    payload,
  );
  if (result._tag !== "held") return result;
  const effects: Array<{ readonly label: string; readonly detail: string }> = [];
  if (preview)
    effects.push({
      label: "Number",
      detail: `Next available: ${preview}`,
    });
  if (payload.action.spawn) {
    const previewTitle = renderSpawnTitle(row, payload.action.spawn.titleTemplate, preview);
    effects.push({
      label: "Creates",
      detail: `${previewTitle} in ${target?.def?.name ?? "Work"}`,
    });
  }
  return {
    ...result,
    label: payload.action.label,
    patch: payload.action.patch,
    ...(effects.length ? { effects } : {}),
  };
});
export const confirm = Effect.fn("AvalonSpaces.confirmAction")(function* (
  read: ReadSpace,
  people: readonly PersonIdentity[],
  input: AvalonSpaceActionConfirm,
) {
  // Success consumes the revision. Reconstruct the seal without demanding the old row;
  // the gateway's execute still rechecks every precondition inside the claim.
  const { person, payload } = yield* identify(read, people, input);
  if ((yield* payloadHashOf(payload)) !== input.expectedPayloadHash) return yield* conflict;
  yield* own(person, input.opId, input.expectedPayloadHash);
  const result = yield* (yield* ActionGateway).confirm(
    callerOf(person, true),
    governed(read, people, payload.action),
    {
      opId: input.opId,
      expectedPayloadHash: input.expectedPayloadHash,
      payload,
    },
  );
  if (result._tag === "pending") return yield* conflict;
  return result;
});
export const cancel = Effect.fn("AvalonSpaces.cancelAction")(function* (
  person: PersonIdentity,
  opId: string,
) {
  if ((yield* CodingAgentCall) !== undefined) return yield* refused;
  yield* own(person, opId);
  yield* (yield* ActionGateway).cancel(
    callerOf(person, true),
    { name: "record.edit", operation, execute: () => Effect.fail(refused) },
    { opId },
  );
});
