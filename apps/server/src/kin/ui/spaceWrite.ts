import {
  KIN_UI_CREATE_TARGET,
  KinChatError,
  kinSpaceCanChoose,
  kinSpaceRegisterId,
  parseKinMoney,
  type KinSpaceChange,
  type KinSpaceField,
  type KinSpaceRow,
  type KinSpaceValue,
  type KinUiCell,
  type KinUiEditPayload,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { PersonIdentity } from "../chat/KinIdentity.ts";
import { payloadHashOf } from "../operations/ActionGateway.ts";
import { holds } from "../people/handoverRows.ts";
import * as KinSpaces from "../spaces/KinSpaces.ts";
import { homeCurrency } from "../work/companyProfile.ts";
import { KinRecords } from "../work/KinRecords.ts";
import { listDef } from "../work/registers.ts";
import { cellOf, figureOf, liveSource, notFound, readerOf, type UiTarget } from "./bind.ts";

const isChatError = Schema.is(KinChatError);
const invalid = (message: string) => new KinChatError({ reason: "invalid_state", message });
const badValue = () => invalid("Check the values for this record and try again.");
export const stale = () =>
  invalid("This changed since you saw it, so nothing was changed. Look again and try once more.");
const denied = () =>
  new KinChatError({ reason: "not_allowed", message: "You can't make this change here." });

type Change = Extract<KinSpaceChange, { _tag: "add" | "edit" }>;
const spaceValue = (
  field: KinSpaceField,
  value: KinUiCell,
  currency: string,
): KinSpaceValue | undefined => {
  if (value === null) return null;
  switch (field.kind) {
    case "money": {
      const parsed = parseKinMoney(String(value), currency);
      return "money" in parsed ? parsed.money : undefined;
    }
    case "number":
      return typeof value === "number" ? value : undefined;
    case "choice": {
      const id = typeof value === "boolean" ? (value ? "yes" : "no") : value;
      return field.options?.some((one) => one.id === id) ? id : undefined;
    }
    default:
      return typeof value === "string" ? value : undefined;
  }
};

/** Build the same lazy write for review and again inside the gateway transaction, never from client-supplied register names. */
export const prepareWrite = Effect.fn("KinUi.prepareWrite")(function* (
  people: readonly PersonIdentity[],
  target: UiTarget,
  payload: Pick<KinUiEditPayload, "actionId" | "values" | "key" | "rev" | "clientRequestId">,
  phase: "propose" | "confirm",
) {
  const { orgId } = target;
  const { person } = yield* readerOf(people, target);
  const compiled = yield* figureOf(target);
  const action = compiled.actions.get(payload.actionId)?.action;
  if (!action || action.kind === "reply") return yield* notFound();
  const dataset = compiled.program.data.find((one) => one.id === action.data);
  if (dataset?.source !== "space") return yield* notFound();
  const given = new Map(payload.values.map(({ field, value }) => [field, value]));
  if (
    given.size !== payload.values.length ||
    given.size !== action.fields.length ||
    action.fields.some(({ field }) => !given.has(field))
  )
    return yield* invalid("Send a value for each field the form changes, once.");

  const ordered = action.fields.map(({ field }) => ({ field, value: given.get(field)! }));
  const { space, part, limit } = dataset;
  const { viewer, view, bodyHash, descriptor } = yield* liveSource(people, orgId, dataset);
  const { list } = descriptor;
  const register = kinSpaceRegisterId(list);
  const def = yield* listDef(orgId, register ?? list);
  if (register && !def) return yield* notFound();
  const currency = def?.currency ?? (yield* homeCurrency(orgId));
  const { key, rev } = payload;
  let row: KinSpaceRow | undefined;
  if (action.kind === "spaceEdit") {
    const read =
      phase === "confirm"
        ? yield* KinSpaces.partRows(people, { orgId, space, part }, viewer, key)
        : yield* KinSpaces.rows(people, { orgId, space, part, limit });
    row = read?.rows.find((one) => one.key === key);
    if (!row) return yield* notFound();
    if (!row.can.edit) return yield* denied();
    if (row.rev !== rev) return yield* stale();
    const stored = yield* (yield* KinRecords).get(orgId, key);
    if (stored?.registerId !== (register ?? list) || stored.rev !== rev) return yield* stale();
  } else {
    if (key !== KIN_UI_CREATE_TARGET.selection || rev !== KIN_UI_CREATE_TARGET.revision)
      return yield* badValue();
    if (list !== "work" && !view.can.add.includes(list)) return yield* denied();
  }
  const values: Record<string, KinSpaceValue> = {};
  for (const { field, value } of ordered) {
    const spec = descriptor.fields.find((one) => one.name === field);
    if (!spec?.writes || spec.attachment) return yield* denied();
    const typed = spaceValue(spec, value, currency);
    if (typed === undefined) return yield* badValue();
    if (
      list !== "work" &&
      !kinSpaceCanChoose(list, field, typeof typed === "string" ? typed : null, row)
    )
      return yield* badValue();
    values[field] = typed;
  }
  const change: Change = row
    ? { _tag: "edit", list, key, rev, values }
    : {
        _tag: "add",
        list,
        clientRequestId: yield* payloadHashOf({
          figure: target.figureId,
          person: person.personId,
          request: payload.clientRequestId,
        }),
        values,
      };
  const schemaHash = yield* payloadHashOf({
    action,
    dataset,
    list,
    bodyHash,
    rev: view.rev,
    teamRev: view.team?.rev,
    fields: descriptor.fields,
    def,
    values,
    money: yield* holds(orgId, person.personId, "money"),
    clients: yield* holds(orgId, person.personId, "clients"),
    books: yield* holds(orgId, person.personId, "books"),
  });
  const caller = KinSpaces.personCaller(people, orgId, "kin.spaces.change");
  if (isChatError(caller)) return yield* caller;
  const write = yield* KinSpaces.prepareChange(caller, { orgId, space, change });
  const name = def?.name ?? list;
  return {
    write,
    schemaHash,
    record: row ? `${name}: ${row.values.title ?? row.key}` : `Create in ${name}`,
    person,
    ordered,
    creating: !row,
    changes: ordered.map(({ field }) => ({
      field,
      before: cellOf(row?.values[field]),
      after: cellOf(values[field]),
    })),
  };
});
