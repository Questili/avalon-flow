import {
  AvalonChatError,
  AvalonDealStageId,
  AvalonWorkPrincipal,
  AvalonWorkUpdateInput,
  isCalendarDay,
  avalonSpaceCanChoose,
  avalonSpaceRegisterId,
  avalonSpaceValueKey,
  type AvalonSpaceChangeInput,
  type AvalonSpaceCustomField,
  type AvalonSpaceList,
  type AvalonSpaceValue,
  type AvalonSpaceValues,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { summarizeWorkUpdateArgs } from "../operations/Operations.ts";
import { REFUSAL_WORDS } from "../refusalWords.ts";
import { sectionOnFor } from "../shell/AvalonShell.ts";
import { stagesOf } from "../work/dealStages.ts";
import * as Deals from "../work/deals.ts";
import { AvalonRecords } from "../work/AvalonRecords.ts";
import { CodingAgentCall } from "../work/keyCall.ts";
import * as Clients from "../work/ownerClients.ts";
import * as Money from "../work/ownerMoney.ts";
import * as Work from "../work/ownerWork.ts";
import { principalOfText } from "../work/projectSpine.ts";
import { byKey, notFound, type RecordRow } from "../work/recordRows.ts";
import { checkFields, isUnissuedDraft, listDef, RegisterLinkViewer } from "../work/registers.ts";
import {
  crmVisible,
  hasLiveTeamSession,
  mayWriteProject,
  seenBy,
  teamClients,
  teamGuard,
  viewerOfPeople,
  type AvalonViewer,
} from "../work/teamView.ts";
import { customFor } from "./customFields.ts";
import { isSpaceRegister } from "./customRegisterSource.ts";
import { decodeEntryCreate, entryPatch } from "./entryPatch.ts";
import type { SpaceCaller } from "./AvalonSpaces.ts";
import { registerFields } from "./spaceOpen.ts";
import { governedTransition, workFields } from "./workSources.ts";

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const isChatError = Schema.is(AvalonChatError);
const notHere = new AvalonChatError({ reason: "not_allowed", message: REFUSAL_WORDS.ownerOnly });

const CLIENT_WRITES = new Set(["title", "source", "owner", "notes"]);
const textOf = (value: AvalonSpaceValue | undefined) =>
  value === undefined ? undefined : typeof value === "string" ? value : null;

/** A change's values as Clients' writer takes them; anything else is refused in plain words. */
const clientWrites = (values: AvalonSpaceValues) => {
  const other = Object.keys(values).find((name) => !CLIENT_WRITES.has(name));
  if (other !== undefined)
    return invalid(
      `${other} changes on its own or in Clients, not here. A space changes title, source, owner and notes.`,
    );
  const notText = Object.entries(values).find(
    ([, value]) => value !== null && typeof value !== "string",
  );
  if (notText !== undefined) return invalid(`${notText[0]} takes text.`);
  const title = textOf(values.title);
  const source = textOf(values.source);
  const notes = textOf(values.notes);
  const ownerText = textOf(values.owner);
  const owner = ownerText == null ? undefined : principalOfText(ownerText);
  if (ownerText != null && owner === null)
    return invalid("Looks after is a person or an agent of the company.");
  return {
    ...(title == null || title.trim() === "" ? {} : { name: title.trim() }),
    ...(source === undefined ? {} : { source: source === null || source === "" ? null : source }),
    ...(notes === undefined ? {} : { notes: notes ?? "" }),
    ...(owner == null ? {} : { owner: owner as AvalonWorkPrincipal }),
  };
};

const registerFilesOnBuiltin = (change: AvalonSpaceChangeInput["change"]) =>
  (change._tag === "add" || change._tag === "edit") &&
  change.files !== undefined &&
  !isSpaceRegister(change.list);
const decodePrincipal = Schema.decodeUnknownEffect(AvalonWorkPrincipal);
const decodeUpdate = Schema.decodeUnknownEffect(AvalonWorkUpdateInput);
/** A layout grant has no bearing on a value. Recheck the list's own edit rule at save. */
const memberFieldEdit = Effect.fn("AvalonSpaces.memberFieldEdit")(function* (
  { orgId, personId }: PersonIdentity,
  list: AvalonSpaceList,
  row: RecordRow,
) {
  const { recordId } = row;
  if (list !== "work" && list !== "invoices" && !(yield* hasLiveTeamSession(orgId, personId)))
    return false;
  switch (list) {
    case "work":
      // Same probe as teamCan.edit; AvalonRecords separately validates the one generated field.
      yield* teamGuard(orgId, personId, { row, changes: true, input: {} });
      return true;
    case "projects":
      return yield* mayWriteProject(orgId, personId, row);
    case "clients":
      return (
        row.ownerKind === "person" &&
        row.ownerId === personId &&
        (yield* teamClients(orgId, personId, [recordId])).has(recordId)
      );
    case "deals":
      return (
        Deals.canFor(viewerOfPeople([personId]), row).edit &&
        (yield* crmVisible(orgId, personId, [recordId])).has(recordId)
      );
    case "invoices":
      // AvalonRecords checks the entire patch with writerOf: on the project, with Money, a draft.
      return row.state === "open";
    default:
      // A team list's entries change through Work (`change`), never as a space field.
      return false;
  }
});

const customEdit = (c: AvalonSpaceChangeInput["change"]) =>
  c._tag === "edit" && Object.keys(c.values).some((name) => name.startsWith("xSpace"));

export const writeAudit = ({ space, change: c }: AvalonSpaceChangeInput) => {
  if (c._tag === "edit" && !customEdit(c)) {
    if (c.list === "work")
      return {
        name: "work.update" as const,
        target: c.key,
        args: summarizeWorkUpdateArgs(c.key, c.values),
      };
    if (c.list === "deals")
      return {
        name: "deals.move" as const,
        target: c.key,
        args: { space, key: c.key, stage: c.values.stage },
      };
  }
  return {
    name: c._tag === "add" ? ("record.add" as const) : ("record.edit" as const),
    target: c._tag === "add" ? space : c.key,
    ...(c._tag === "remove" || c._tag === "restore" ? { operation: "record." + c._tag } : {}),
    args: {
      space,
      list: c.list,
      ...(c._tag === "add" ? {} : { key: c.key }),
      ...("values" in c
        ? { fields: [...Object.keys(c.values), ...Object.keys(c.files ?? {})].sort() }
        : { action: c._tag }),
    },
  };
};

/** The caller owns the transaction and the single audit row. Review prepares but never runs the write. */
export const canonicalWrite = Effect.fn("AvalonSpaces.canonicalWrite")(function* (
  caller: SpaceCaller,
  { orgId, change: c }: AvalonSpaceChangeInput,
  viewer: AvalonViewer,
  custom: readonly AvalonSpaceCustomField[],
) {
  const { personId } = caller.person;
  if (
    caller.operations.actor.kind !== "person" ||
    caller.operations.via !== "rpc" ||
    caller.operations.actor.personId !== personId ||
    caller.operations.orgId !== orgId ||
    (yield* CodingAgentCall) !== undefined
  )
    return yield* notHere;
  if (registerFilesOnBuiltin(c)) return yield* invalid("Choose a file field on a team list.");
  if (c.list === "list:expenses") return yield* invalid("Edit an expense in Money.");
  const register = avalonSpaceRegisterId(c.list);
  const editsCustom = customEdit(c);
  if (
    c._tag === "recordPayment" ||
    c._tag === "voidPayment" ||
    (c.list === "invoices" && c._tag === "edit" && !editsCustom)
  ) {
    const sql = yield* SqlClient.SqlClient;
    if (c.list === "invoices") {
      if (!(yield* workFields(orgId, viewer, "invoices"))) return yield* notHere;
    } else if (
      !register ||
      !(yield* registerFields(orgId, viewer, c.list)) ||
      !(yield* listDef(orgId, register))?.payments
    )
      return yield* notHere;
    const [record] = yield* sql<{
      rev: number;
      state: string;
      fieldsJson: string;
    }>`SELECT r.rev,r.state,r.fields_json AS fieldsJson FROM avalon_records r
          WHERE r.org_id=${orgId} AND r.register_id=${register ?? c.list} AND r.key=${c.key}
          AND r.confirmed=1 AND r.state <> 'dropped' AND ${seenBy(sql, viewer)}`;
    if (!record) return yield* notFound(c.key);
    if (c._tag === "edit") {
      if (Object.keys(c.values).length !== 1 || !Object.hasOwn(c.values, "amount") || c.files)
        return yield* invalid("Change only the invoice amount.");
      if (record.rev !== c.rev)
        return yield* new AvalonChatError({
          reason: "conflict",
          message: "The invoice changed. Read it again.",
        });
      if (
        viewer._tag !== "ownerLevel" ||
        !(yield* isUnissuedDraft(orgId, { ...record, registerId: c.list }))
      )
        return yield* notHere;
      const asked = yield* decodeUpdate({
        orgId,
        key: c.key,
        rev: c.rev,
        amount: c.values.amount,
      }).pipe(Effect.mapError(() => invalid("Check the invoice amount.")));
      return Work.update(caller.people, asked);
    }
    yield* Work.booksHolder(caller.people, orgId);
    return c._tag === "recordPayment"
      ? Money.recordPayment(caller.people, { ...c, orgId })
      : Money.voidPayment(caller.people, { ...c, orgId });
  }
  if (register !== null) {
    if (c._tag === "remove" || c._tag === "restore")
      return yield* invalid("Open the entry to archive it or bring it back.");
    const fields = yield* registerFields(orgId, viewer, c.list);
    const def = fields ? yield* listDef(orgId, register) : undefined;
    if (!fields || !def) return yield* notHere;
    if (def.payments || def.visibility?.requiresBooks)
      yield* Work.booksHolder(caller.people, orgId);
    const patch = yield* entryPatch(orgId, viewer, c, fields, def);
    const problem = patch.fields && checkFields(def, patch.fields);
    if (problem) return yield* problem;
    if (c._tag === "add") {
      const made = yield* decodeEntryCreate({
        ...patch,
        orgId,
        list: register,
        clientRequestId: c.clientRequestId,
      }).pipe(Effect.mapError(() => invalid("A value doesn't fit this list.")));
      return Work.create(caller.people, made).pipe(
        Effect.provideService(RegisterLinkViewer, viewer),
      );
    }
    const record = yield* byKey(orgId, c.key);
    if (!record || record.registerId !== register) return yield* notFound(c.key);
    if (yield* governedTransition(orgId, viewer, def, c.key, patch))
      return yield* invalid("Use the list action for this change.");
    if ("owner" in patch) {
      if (Object.keys(patch).length !== 1) return yield* invalid("Change the owner separately.");
      const to = yield* decodePrincipal(patch.owner).pipe(
        Effect.mapError(() => invalid("Choose an owner.")),
      );
      return Work.assign(caller.people, { orgId, key: c.key, rev: c.rev, to });
    }
    const asked = yield* decodeUpdate({ ...patch, orgId, key: c.key, rev: c.rev }).pipe(
      Effect.mapError(() => invalid("A value doesn't fit this list.")),
    );
    return Work.update(caller.people, asked).pipe(
      Effect.provideService(RegisterLinkViewer, viewer),
    );
  }
  if (editsCustom && c._tag === "edit") {
    const names = Object.keys(c.values);
    const name = names[0]!;
    const value = c.values[name] === "" ? null : c.values[name];
    if (names.length !== 1) return yield* invalid("Change one space field at a time.");
    const actor = yield* Work.viewerOf([caller.person], orgId);
    const field = customFor(custom, c.list).find((one) => one.name === name);
    if (!field) return yield* invalid("This field is no longer available.");
    const visible =
      c.list === "clients" || c.list === "deals"
        ? (yield* sectionOnFor(orgId, c.list)) && (yield* Clients.switchedOn(orgId, viewer))
        : yield* workFields(orgId, viewer, c.list);
    if (!visible) return yield* notHere;
    const record = yield* byKey(orgId, c.key);
    if (
      !record ||
      record.registerId !== c.list ||
      record.confirmed !== 1 ||
      record.state === "dropped" ||
      (c.list === "deals" && record.state !== "open") ||
      (actor.teammate && !(yield* memberFieldEdit(actor.person, c.list, record)))
    )
      return yield* notFound(c.key);
    if (
      field.format === "date" &&
      value !== null &&
      (typeof value !== "string" || !isCalendarDay(value))
    )
      return yield* invalid("Enter a date as YYYY-MM-DD, like 2028-02-29.");
    if (value !== null && typeof value !== "string")
      return yield* invalid("Change one space field at a time.");
    const records = yield* AvalonRecords;
    return Work.asViewer(
      actor,
      records.update(
        orgId,
        {
          ...(c.list === "invoices" ? Work.writerOf(actor) : Work.ownerWriter(actor.person)),
          spaceField: field,
          ...(actor.teammate && c.list === "clients" ? { namesSeenBy: personId } : {}),
          ...(c.list === "deals" ? { deal: true as const } : {}),
        },
        c.key,
        { fields: { [name]: value } },
        c.rev,
      ),
    );
  }
  if (c.list === "work" && c._tag === "add") {
    if (c.values.state !== undefined)
      return yield* invalid("A new task starts open. Leave out its status.");
    if (Object.keys(c.values).some((key) => key !== "title"))
      return yield* invalid("Enter only a task name.");
    const made = yield* decodeEntryCreate({
      orgId,
      title: c.values.title,
      clientRequestId: c.clientRequestId,
    }).pipe(Effect.mapError(() => invalid("Check the task name.")));
    return Work.create(caller.people, made);
  }
  if (c.list === "work" && c._tag === "edit") {
    const [field, ...more] = Object.keys(c.values);
    if (more.length || (field !== "title" && field !== "state"))
      return yield* invalid("Change the task name or status one at a time.");
    if (!avalonSpaceCanChoose(c.list, field, avalonSpaceValueKey(c.values[field])))
      return yield* invalid("Drop a task from its own page.");
    const asked = yield* decodeUpdate({
      orgId,
      key: c.key,
      rev: c.rev,
      [field]: c.values[field],
    }).pipe(Effect.mapError(() => invalid("Check the task name or status.")));
    const record = yield* byKey(orgId, c.key);
    if (record?.registerId !== "work") return yield* notHere;
    return Work.update(caller.people, asked);
  }
  if (c.list === "deals") {
    if (c._tag !== "edit")
      return yield* invalid("A deal is added through its own form, and won or lost on its page.");
    const other = Object.keys(c.values).find((name) => name !== "stage");
    const stage = c.values.stage;
    if (other !== undefined || typeof stage !== "string")
      return yield* invalid(
        "A space moves a deal between stages; the rest changes on its own page.",
      );
    const { stages } = yield* stagesOf(orgId);
    if (!stages.some((one) => one.id === stage))
      return yield* invalid(`Stage is one of ${stages.map((one) => one.name).join(", ")}.`);
    return Deals.move(caller.people, {
      orgId,
      key: c.key,
      rev: c.rev,
      to: { _tag: "stage", stage: AvalonDealStageId.make(stage) },
    }).pipe(Effect.map((out) => out.deal));
  }
  if (c.list !== "clients") return yield* invalid("Open the record to change it.");
  switch (c._tag) {
    case "add": {
      const kind = textOf(c.values.kind);
      const fields = clientWrites(
        Object.fromEntries(Object.entries(c.values).filter(([name]) => name !== "kind")),
      );
      if (isChatError(fields)) return yield* fields;
      if (fields.name === undefined) return yield* invalid("A new one needs a name.");
      const { name, ...rest } = fields;
      return Clients.createParty(caller.people, {
        orgId,
        name,
        ...(kind === "prospect"
          ? { prospect: true }
          : kind === "vendor"
            ? { kind: "vendor" as const }
            : {}),
        ...(rest.source == null ? {} : { source: rest.source }),
        ...(rest.notes === undefined || rest.notes === "" ? {} : { notes: rest.notes }),
        ...(rest.owner === undefined ? {} : { owner: rest.owner }),
        clientRequestId: c.clientRequestId,
      });
    }
    case "edit": {
      const fields = clientWrites(c.values);
      if (isChatError(fields)) return yield* fields;
      return Clients.updateParty(caller.people, { orgId, key: c.key, rev: c.rev, ...fields });
    }
    case "remove":
    case "restore":
      return Clients.updateParty(caller.people, {
        orgId,
        key: c.key,
        rev: c.rev,
        active: c._tag === "restore",
      });
  }
});
