import type { KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { Brought } from "../compare/bringOver.ts";
import type { Catalog, KindTable } from "../store/catalog.ts";
import type { Raw } from "../types.ts";

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

type OldChangeRow = {
  readonly seq: number;
  readonly recordId: string;
  readonly rev: number;
  readonly at: number;
  readonly actorKind: string;
  readonly actorId: string | null;
  readonly via: string;
  readonly kind: string;
  readonly fieldsJson: string;
};

type OldFieldDiff = {
  readonly field?: unknown;
  readonly from?: unknown;
  readonly to?: unknown;
};

/** Maps old `kin_record_changes` field names to the engine field name for a given kind. */
const fieldNameFor = (kind: string, oldField: string): string | undefined => {
  if (oldField === "state") return "stage";
  if (oldField === "title")
    return ["clients", "contacts", "projects", "milestones", "deals"].includes(kind)
      ? "name"
      : "what";
  if (oldField === "notes") return "notes";
  if (oldField === "sensitive") return "private";
  if (oldField === "teamShared") return "shared";
  if (oldField === "confirmed") return "suggested";
  if (oldField === "urgent") return "urgent";
  if (oldField === "side") return "side";
  if (oldField === "repo") return "repo";
  if (oldField === "partyId" || oldField === "party")
    return kind === "expenses" ? "supplier" : "client";
  if (oldField === "projectId" || oldField === "project") return "project";
  if (oldField === "waitingOn") return "waiting_on";
  if (oldField === "owner") {
    if (kind === "tasks") return "owner";
    if (kind === "projects") return "lead";
    if (kind === "deals") return "keeper";
    return "looks_after";
  }
  if (oldField === "due" || oldField === "dueAt") {
    if (kind === "projects") return "target";
    if (kind === "deals") return "expected";
    if (kind === "quotes") return "valid_until";
    if (kind === "subscriptions") return "renews";
    return "due";
  }
  if (oldField === "date" || oldField === "dateAt") {
    if (kind === "invoices" || kind === "credit_notes") return "issued";
    if (kind === "quotes" || kind === "receipts") return "dated";
    if (kind === "expenses") return "bought";
    return undefined;
  }
  if (oldField === "amount" || oldField === "amountMinor")
    return kind === "invoices" || kind === "quotes" ? "typed_total" : "amount";
  if (oldField === "category") return kind === "tasks" ? "type" : "category";
  if (oldField === "repeat") return "repeat_every";
  const bare = oldField.startsWith("fields.") ? oldField.slice("fields.".length) : oldField;
  const camel: Readonly<Record<string, string>> = {
    alsoOn: "with",
    attendees: "attending",
    where: "place",
    reason: "why",
    from: "promised_in",
    promisedTo: "promised_to",
    role: "job",
    accountsForTax: "accounts_for_tax",
    placeOfSupply: "place_of_supply",
    billableHours: "hours",
    hourlyRate: "hourly_rate",
    hourlyCap: "hourly_cap",
    agreedTotal: "agreed_total",
    startsOn: "starts",
    renewsOn: "renews",
    noticeDays: "notice_days",
    members: "people",
    lostReason: "lost_reason",
    billToName: "bill_to_name",
    billToAddress: "bill_to_address",
    billToTaxNumber: "bill_to_tax_number",
    billToPlace: "bill_to_place",
    billToEmail: "bill_to_email",
    paidWith: "paid_with",
    paidBy: "paid_by",
    fundedBy: "funded_by",
    reimbursement: "payback",
    billingCycle: "cycle",
    usedFor: "used_for",
    usedBy: "used_by",
  };
  return camel[bare] ?? bare;
};

const whoOf = (kind: string, id: string | null): string =>
  id === null || kind === "system" ? "" : kind === "agent" ? `agent:${id}` : id;

const rawOf = (
  value: unknown,
  fieldName: string,
  idOf: ReadonlyMap<string, string>,
): Raw | undefined => {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (typeof value === "number" || typeof value === "string") {
    if (fieldName === "client" || fieldName === "project" || fieldName === "supplier")
      return idOf.get(String(value)) ?? String(value);
    return value;
  }
  if (Array.isArray(value)) return value.map((item) => String(item));
  if (typeof value === "object") {
    const rec = value as Record<string, unknown>;
    if (typeof rec.minor === "number") return rec.minor;
    if (rec._tag === "person" && typeof rec.personId === "string") return rec.personId;
    if (rec._tag === "agent" && typeof rec.agentId === "string") return `agent:${rec.agentId}`;
    return JSON.stringify(value);
  }
  return String(value);
};

const snapshotOf = (table: KindTable, rec: Brought): string => {
  const out: Record<string, Raw> = {};
  if (rec.stage !== null) out.stage = rec.stage;
  for (const col of table.live.values()) {
    const value = rec.cells[col.name] ?? null;
    if (value !== null) out[String(col.field)] = value;
  }
  return JSON.stringify(out);
};

export type HistoryCarryResult = {
  /** Total history rows inserted into `kin_engine_changes` for moved records. */
  readonly totalEntries: number;
  /** Number of original `kin_record_changes` rows carried verbatim with actor and timestamp. */
  readonly fromOldChanges: number;
  /** Expected minimum history count per engine rid (for verification). */
  readonly expectedByRid: ReadonlyMap<number, number>;
};

/**
 * Carries every moved record's full change log (`kin_record_changes`) and creation/reversal audit
 * trail into `kin_engine_changes`, preserving original `at`, `by_id`, `via`, `op`, `was` and
 * `became` under the engine's numeric field ids so viewer-sight filtering works identically.
 */
export const carryHistory = Effect.fn("SpaceMovein.carryHistory")(function* (input: {
  readonly orgId: KinOrgId;
  readonly definition: number;
  readonly catalog: Catalog;
  readonly records: ReadonlyArray<Brought>;
  readonly rids: ReadonlyMap<string, number>;
  readonly idOf: ReadonlyMap<string, string>;
}) {
  const sql = yield* SqlClient.SqlClient;
  const oldChanges = yield* sql<OldChangeRow>`SELECT seq, record_id AS "recordId", rev, at,
      actor_kind AS "actorKind", actor_id AS "actorId", via, kind, fields_json AS "fieldsJson"
    FROM kin_record_changes WHERE org_id = ${input.orgId}
    ORDER BY seq ASC`;
  const changesByRecord = Map.groupBy(oldChanges, (row) => row.recordId);

  // One primary Brought record per old `record_id` carries its `kin_record_changes` timeline.
  const primaryEngineIdBySource = new Map<string, string>();
  for (const rec of input.records)
    if (input.idOf.get(rec.from.recordId) === rec.id)
      primaryEngineIdBySource.set(rec.from.recordId, rec.id);

  let totalEntries = 0;
  let fromOldChanges = 0;
  const expectedByRid = new Map<number, number>();
  const bump = (rid: number) => expectedByRid.set(rid, (expectedByRid.get(rid) ?? 0) + 1);

  for (const rec of input.records) {
    const table = input.catalog.get(rec.kind);
    const rid = input.rids.get(rec.id);
    if (table === undefined || rid === undefined) continue;

    const isPrimary = primaryEngineIdBySource.get(rec.from.recordId) === rec.id;
    const timeline = isPrimary ? (changesByRecord.get(rec.from.recordId) ?? []) : [];

    if (timeline.length > 0) {
      for (const [index, entry] of timeline.entries()) {
        const parsedDiffs = Option.getOrUndefined(decodeJson(entry.fieldsJson));
        const diffs = Array.isArray(parsedDiffs)
          ? (parsedDiffs as ReadonlyArray<OldFieldDiff>)
          : [];
        const was: Record<string, Raw> = {};
        const became: Record<string, Raw> = {};
        let stageMoved = false;
        for (const diff of diffs) {
          if (typeof diff.field !== "string") continue;
          const mapped = fieldNameFor(rec.kind, diff.field);
          if (mapped === undefined) continue;
          if (mapped === "stage") {
            stageMoved = true;
            const fromV = rawOf(diff.from, mapped, input.idOf);
            const toV = rawOf(diff.to, mapped, input.idOf);
            if (fromV !== undefined) was.stage = fromV;
            if (toV !== undefined) became.stage = toV;
            continue;
          }
          const col = table.live.get(mapped);
          if (col === undefined) continue;
          const fromV = rawOf(diff.from, mapped, input.idOf);
          const toV = rawOf(diff.to, mapped, input.idOf);
          if (fromV !== undefined) was[String(col.field)] = fromV;
          if (toV !== undefined) became[String(col.field)] = toV;
        }
        const op = entry.kind === "created" && index === 0 ? "add" : stageMoved ? "move" : "edit";
        const becameJson =
          op === "add" && Object.keys(became).length === 0
            ? snapshotOf(table, rec)
            : encodeJson(became);
        yield* sql`INSERT INTO kin_engine_changes
            (org_id, kind, rid, rev, at, by_id, via, op, definition, was, became)
          VALUES (${input.orgId}, ${table.kind}, ${rid}, ${entry.rev}, ${entry.at},
            ${whoOf(entry.actorKind, entry.actorId)}, ${entry.via}, ${op}, ${input.definition},
            ${encodeJson(was)}, ${becameJson})`;
        totalEntries += 1;
        fromOldChanges += 1;
        bump(rid);
      }
      if (rec.reversed) {
        yield* sql`INSERT INTO kin_engine_changes
            (org_id, kind, rid, rev, at, by_id, via, op, definition, was, became)
          VALUES (${input.orgId}, ${table.kind}, ${rid}, ${timeline.at(-1)!.rev + 1},
            ${rec.from.changedAt}, ${rec.from.addedBy ?? ""}, 'movein', 'reverse',
            ${input.definition}, '{}', '{}')`;
        totalEntries += 1;
        bump(rid);
      }
      continue;
    }

    // Companion/posted rows (payments, advances, touches, steps, lines, bank statements/lines):
    // record their original creation (and reversal, if voided/removed) with who and when.
    yield* sql`INSERT INTO kin_engine_changes
        (org_id, kind, rid, rev, at, by_id, via, op, definition, was, became)
      VALUES (${input.orgId}, ${table.kind}, ${rid}, 1, ${rec.from.addedAt},
        ${rec.from.addedBy ?? ""}, 'movein', 'add', ${input.definition}, '{}',
        ${snapshotOf(table, rec)})`;
    totalEntries += 1;
    bump(rid);
    if (rec.reversed) {
      yield* sql`INSERT INTO kin_engine_changes
          (org_id, kind, rid, rev, at, by_id, via, op, definition, was, became)
        VALUES (${input.orgId}, ${table.kind}, ${rid}, 2, ${rec.from.changedAt},
          ${rec.from.addedBy ?? ""}, 'movein', 'reverse', ${input.definition}, '{}', '{}')`;
      totalEntries += 1;
      bump(rid);
    }
  }

  return { totalEntries, fromOldChanges, expectedByRid } satisfies HistoryCarryResult;
});
