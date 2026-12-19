import {
  KinChatError,
  type KinOrgId,
  type KinRegisterAction,
  type KinSpaceRow,
  type KinWorkUpdateInput,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type { PersonIdentity } from "../chat/KinIdentity.ts";
import { issueEntry } from "../gendocs/amounts.ts";
import * as Numbers from "../gendocs/numbering.ts";
import { KinRecords } from "../work/KinRecords.ts";
import { byKey } from "../work/recordRows.ts";
import {
  numberingOf,
  RegisterActionKey,
  RegisterLinkViewer,
  type ListDef,
} from "../work/registers.ts";
import type { KinViewer } from "../work/teamView.ts";
import { customPlan, resolveCustomRegister } from "./customRegisterSource.ts";
import { decodeEntryCreate, entryPatch } from "./entryPatch.ts";
import { canWriteRegister, registerPolicy } from "./registerPolicy.ts";

export const refused = new KinChatError({
  reason: "not_allowed",
  message: "This action isn't available.",
});
export const conflict = new KinChatError({
  reason: "conflict",
  message: "This entry or action changed. Open it again.",
});

export const needsConfirm = (action: KinRegisterAction) =>
  action.requiresConfirm || !!action.spawn || !!action.issueNumber || !!action.inputs?.length;

export const renderSpawnTitle = (row: KinSpaceRow, titleTemplate: string, number?: string) =>
  titleTemplate.replace(/\{\{?\s*(key|title|number)\s*\}\}?/g, (_, token: string) =>
    token === "title"
      ? String(row.values.title)
      : token === "number"
        ? (number ?? row.key)
        : row.key,
  );

const isTeamOpen = (def: ListDef) => {
  const policy = registerPolicy(def.id, def);
  return def.team === true && !policy.neverTeam && !def.sensitive;
};

// A spawned follow-up copies source fields (title/key/number); never target a register wider than source.
const targetAudienceWider = (source: ListDef, target: ListDef) => {
  if (!isTeamOpen(target)) return false;
  if (!isTeamOpen(source)) return true;
  const from = registerPolicy(source.id, source);
  const to = registerPolicy(target.id, target);
  if (from.requiresBooks && !to.requiresBooks) return true;
  if (from.place !== "none" && to.place !== from.place) return true;
  return false;
};

// A target need not have its own page here. Its live register and link field, never the
// source Space's layout grant, decide whether it can receive this record.
export const spawnTarget = Effect.fn("KinSpaces.spawnTarget")(function* (
  orgId: KinOrgId,
  viewer: KinViewer,
  source: ListDef,
  { list, linkField }: NonNullable<KinRegisterAction["spawn"]>,
) {
  if (list === "work") return (yield* canWriteRegister(orgId, viewer)) ? { rev: 0 } : undefined;
  const def = yield* resolveCustomRegister(orgId, viewer, `list:${list}`);
  if (!def || !(yield* canWriteRegister(orgId, viewer, def)) || targetAudienceWider(source, def))
    return;
  const { fields } = yield* customPlan(orgId, viewer, def);
  if (
    linkField &&
    !fields.some(
      (f) => f.name === linkField && f.writes && f.kind === "link" && f.to === `list:${source.id}`,
    )
  )
    return;
  return { rev: def.rev, def, fields };
});
type Target = Effect.Success<ReturnType<typeof spawnTarget>>;

// A plain register need not carry an amount or a billing rule. Use the same running
// series and immutable issuance ledger, within the gateway's record.edit transaction.
const issueRunning = Effect.fn("KinSpaces.issueRunning")(function* (
  person: PersonIdentity,
  def: ListDef,
  recordId: string,
  prefix: string,
) {
  const { orgId, personId } = person;
  const sql = yield* SqlClient.SqlClient;
  const series = prefix + "|running";
  const [next] = yield* sql<{
    seq: number;
  }>`INSERT INTO kin_number_series (org_id,register_id,series,last_seq)
    VALUES (${orgId},${def.id},${series},1)
    ON CONFLICT (org_id,register_id,series) DO UPDATE SET last_seq=last_seq+1
    RETURNING last_seq AS seq`;
  if (!next) return yield* conflict;
  const number = prefix + "/" + String(next.seq).padStart(3, "0");
  if (number.length > Numbers.MAX_NUMBER_LENGTH) return yield* conflict;
  const now = yield* Clock.currentTimeMillis;
  const [issued] = yield* sql`INSERT INTO kin_issued_numbers
    (org_id,register_id,series,seq,number,record_id,issued_at,issued_by_kind,issued_by_id)
    VALUES (${orgId},${def.id},${series},${next.seq},${number},${recordId},${now},'person',${personId})
    ON CONFLICT DO NOTHING RETURNING number`;
  if (!issued) return yield* conflict;
  return number;
});

const loadWork = () => Effect.promise(() => import("../work/ownerWork.ts"));

const spawnRecord = Effect.fn("KinSpaces.spawnRecord")(function* (
  people: readonly PersonIdentity[],
  viewer: KinViewer,
  orgId: KinOrgId,
  row: KinSpaceRow,
  sourceId: string,
  spawn: NonNullable<KinRegisterAction["spawn"]>,
  target: NonNullable<Target>,
  clientRequestId: string,
  sensitive: boolean,
  number?: string,
) {
  const { list, linkField, titleTemplate } = spawn;
  const title = renderSpawnTitle(row, titleTemplate, number);
  const patch =
    target.def && linkField
      ? yield* entryPatch(
          orgId,
          viewer,
          {
            _tag: "add",
            list: `list:${list}`,
            clientRequestId,
            values: { title, [linkField]: row.key },
          },
          target.fields,
          target.def,
        )
      : { title };
  const input = yield* decodeEntryCreate({
    ...patch,
    orgId,
    clientRequestId,
    ...(list !== "work" ? { list } : {}),
  }).pipe(Effect.mapError(() => refused));
  const Work = yield* loadWork();
  const made = yield* Work.create(people, sensitive ? { ...input, sensitive: true } : input).pipe(
    Effect.provideService(RegisterLinkViewer, viewer),
  );
  if (list === "work" || !linkField) {
    const created = yield* byKey(orgId, made.key);
    if (!created || created.registerId !== list) return yield* conflict;
    const writer = Work.writerOf(yield* Work.viewerOf(people, orgId));
    yield* (yield* KinRecords).link(orgId, writer, created.recordId, {
      kind: "record",
      relation: "relates",
      target: sourceId,
      label: row.key,
    });
  }
});

export const executeEffects = Effect.fn("KinSpaces.executeEffects")(function* (
  people: readonly PersonIdentity[],
  viewer: KinViewer,
  def: ListDef,
  row: KinSpaceRow,
  asked: KinWorkUpdateInput,
  action: KinRegisterAction,
  target: Target,
  hash: string,
) {
  const { orgId, key, rev } = asked;
  const Work = yield* loadWork();
  const update = (input: KinWorkUpdateInput) =>
    Work.update(people, input).pipe(
      Effect.provideService(RegisterLinkViewer, viewer),
      Effect.provideService(RegisterActionKey, key),
    );
  if (!action.spawn && !action.issueNumber) {
    const saved = yield* update(asked);
    return { key, rev: saved.rev };
  }
  const record = yield* byKey(orgId, key);
  if (!record || record.rev !== rev || record.registerId !== def.id) return yield* conflict;
  const actor = yield* Work.viewerOf(people, orgId);
  const writer = Work.writerOf(actor);
  const records = yield* KinRecords;
  const rule = numberingOf(def);
  let number: string | undefined;
  if (action.issueNumber) {
    if (yield* Numbers.alreadyIssued(orgId, record)) return yield* conflict;
    if (!rule)
      number = yield* issueRunning(actor.person, def, record.recordId, action.issueNumber.prefix);
  }
  const change =
    number && def.fields.some((field) => field.key === "number")
      ? { ...asked, fields: { ...asked.fields, number } }
      : asked;
  let savedRev = rev;
  if (change.fields || change.state) {
    savedRev = (yield* update(change)).rev;
  }
  if (action.issueNumber && rule) {
    if (actor.teammate || rule.prefix !== action.issueNumber.prefix) return yield* refused;
    const issued = yield* issueEntry(orgId, writer, key).pipe(
      Effect.provideService(RegisterActionKey, key),
    );
    if (!issued.issued || !issued.number) return yield* conflict;
    number = issued.number;
    savedRev = (yield* records.get(orgId, key))!.rev;
  }
  if (action.spawn) {
    if (!target) return yield* refused;
    const keepSensitive =
      record.sensitive === 1 ||
      !isTeamOpen(def) ||
      (def.teamSince != null && record.createdAt < def.teamSince);
    yield* spawnRecord(
      people,
      viewer,
      orgId,
      row,
      record.recordId,
      action.spawn,
      target,
      "spawn_" + hash,
      keepSensitive,
      number,
    );
  }
  // Effect-only actions must consume the source revision too, even with an empty patch.
  if (savedRev === rev && (number || action.spawn)) {
    const saved = yield* records
      .update(orgId, writer, key, {}, rev, [
        { field: number ? "number" : "action", from: null, to: number ?? action.id },
      ])
      .pipe(Effect.provideService(RegisterActionKey, key));
    savedRev = saved.rev;
  }
  return { key, rev: savedRev };
});
