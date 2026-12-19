import {
  KIN_UI_CREATE_TARGET,
  KinChatError,
  KinDealStageId,
  KinPartyCreateInput,
  KinPartyUpdateInput,
  KinWorkPrincipal,
  KinWorkUpdateInput,
  isCalendarDay,
  kinSpaceCanChoose,
  kinSpaceRegisterId,
  parseKinMoney,
  type KinOrgId,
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
import { decodeEntryCreate, entryPatch } from "../spaces/entryPatch.ts";
import { governedTransition } from "../spaces/workSources.ts";
import * as KinSpaces from "../spaces/KinSpaces.ts";
import { homeCurrency } from "../work/companyProfile.ts";
import * as Deals from "../work/deals.ts";
import { KinRecords } from "../work/KinRecords.ts";
import * as Clients from "../work/ownerClients.ts";
import * as Work from "../work/ownerWork.ts";
import { principalOfText } from "../work/projectSpine.ts";
import { checkFields, listDef, RegisterLinkViewer } from "../work/registers.ts";
import { cellOf, figureOf, liveSource, notFound, readerOf, type UiTarget } from "./bind.ts";

const invalid = (message: string) => new KinChatError({ reason: "invalid_state", message });
const badValue = () => invalid("Check the values for this record and try again.");
export const stale = () =>
  invalid("This changed since you saw it, so nothing was changed. Look again and try once more.");
const denied = () =>
  new KinChatError({ reason: "not_allowed", message: "You can't make this change here." });

type Change = Extract<KinSpaceChange, { _tag: "add" | "edit" }>;
const decodeOwner = Schema.decodeUnknownEffect(KinWorkPrincipal);
const decodeUpdate = Schema.decodeUnknownEffect(KinWorkUpdateInput);
const decodeClient = Schema.decodeUnknownEffect(KinPartyCreateInput);
const decodeClientEdit = Schema.decodeUnknownEffect(KinPartyUpdateInput);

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

/** These are the writers behind Spaces, not KinSpaces.change: the gateway already owns Operations.run. */
const prepareEntry = Effect.fn("KinUi.prepareEntry")(function* (
  people: readonly PersonIdentity[],
  orgId: KinOrgId,
  change: Change,
  patch: Record<string, unknown>,
  list?: string,
) {
  if (change._tag === "edit") {
    const { key, rev } = change;
    if ("owner" in patch) {
      if (Object.keys(patch).length !== 1) return yield* invalid("Change the owner separately.");
      const to = yield* decodeOwner(patch.owner).pipe(Effect.mapError(badValue));
      return Work.assign(people, { orgId, key, rev, to });
    }
    const input = yield* decodeUpdate({ ...patch, orgId, key, rev }).pipe(
      Effect.mapError(badValue),
    );
    return Work.update(people, input);
  }
  const made = yield* decodeEntryCreate({
    ...patch,
    orgId,
    ...(list ? { list } : {}),
    clientRequestId: change.clientRequestId,
  }).pipe(Effect.mapError(badValue));
  return Work.create(people, made);
});

const prepareClient = Effect.fn("KinUi.prepareClient")(function* (
  people: readonly PersonIdentity[],
  orgId: KinOrgId,
  change: Change,
) {
  const { title, notes, source, owner } = change.values;
  const fields = {
    ...(title === undefined ? {} : { name: title }),
    ...(notes === undefined ? {} : { notes: notes ?? "" }),
    ...(source === undefined || (change._tag === "add" && !source)
      ? {}
      : { source: source || null }),
    ...(owner === undefined
      ? {}
      : { owner: typeof owner === "string" ? principalOfText(owner) : null }),
  };
  if (change._tag === "add") {
    const input = yield* decodeClient({
      orgId,
      ...fields,
      clientRequestId: change.clientRequestId,
    });
    return Clients.createParty(people, input);
  }
  const input = yield* decodeClientEdit({
    orgId,
    key: change.key,
    rev: change.rev,
    ...fields,
  });
  return Clients.updateParty(people, input);
}, Effect.mapError(badValue));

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
  if (list === "list:expenses") return yield* denied();
  const register = kinSpaceRegisterId(list);
  const def = yield* listDef(orgId, register ?? list);
  if (register && !def) return yield* notFound();
  if (def?.visibility?.requiresBooks || def?.payments) yield* Work.booksHolder(people, orgId);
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
    if (!kinSpaceCanChoose(list, field, typeof typed === "string" ? typed : null, row))
      return yield* list === "work" ? invalid("Drop a task from its own page.") : badValue();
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
  const writer = Effect.fnUntraced(function* () {
    if (register && def) {
      const patch = yield* entryPatch(orgId, viewer, change, descriptor.fields, def);
      if (row && (yield* governedTransition(orgId, viewer, def, row.key, patch)))
        return yield* invalid("Use the list action for this change.");
      const issue = patch.fields && checkFields(def, patch.fields);
      if (issue) return yield* issue;
      const save = yield* prepareEntry(people, orgId, change, patch, register);
      return Effect.provideService(
        Effect.gen(function* () {
          const saved = yield* save;
          return { key: saved.key, rev: saved.rev };
        }),
        RegisterLinkViewer,
        viewer,
      );
    }
    const custom = view.team?.fields?.find(
      (one) => !one.retired && one.list === list && Object.hasOwn(values, one.name),
    );
    if (custom) {
      const value = values[custom.name] || null;
      if (
        !row ||
        Object.keys(values).length !== 1 ||
        (value !== null && typeof value !== "string") ||
        (value !== null && custom.format === "date" && !isCalendarDay(value))
      )
        return yield* badValue();
      const actor = yield* Work.viewerOf(people, orgId);
      const records = yield* KinRecords;
      return Work.asViewer(
        actor,
        records.update(
          orgId,
          {
            ...Work.writerOf(actor),
            spaceField: custom,
            ...(list === "deals" ? { deal: true as const } : {}),
          },
          key,
          { fields: { [custom.name]: value } },
          rev,
        ),
      );
    }
    switch (list) {
      case "clients":
        return yield* prepareClient(people, orgId, change);
      case "deals":
        if (!row || typeof values.stage !== "string") return yield* denied();
        return Deals.move(people, {
          orgId,
          key,
          rev,
          to: { _tag: "stage", stage: KinDealStageId.make(values.stage) },
        }).pipe(Effect.map((out) => out.deal));
      case "work":
        if (!row && values.state !== undefined)
          return yield* invalid("A new task starts open. Leave out its status.");
        return yield* prepareEntry(people, orgId, change, values);
      case "invoices":
        if (!row || viewer._tag !== "ownerLevel" || row.values.state !== "open" || !values.amount)
          return yield* denied();
        return yield* prepareEntry(people, orgId, change, values);
      default:
        return yield* denied();
    }
  });
  const name = def?.name ?? list;
  return {
    write: yield* writer(),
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
