import type { AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { parseAmount } from "../../work/money.ts";
import { type BroughtOver, momentIn } from "../compare/bringOver.ts";
import type { C, Field } from "../lang.ts";
import type { Catalog } from "../store/catalog.ts";
import type { Raw } from "../types.ts";

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const decodeDiffs = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        field: Schema.String,
        from: Schema.NullOr(Schema.String),
        to: Schema.NullOr(Schema.String),
      }),
    ),
  ),
);

/** What each old stage is called now. A kind not named keeps its stages' own names. */
const STAGES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  clients: { open: "active", dropped: "closed" },
  contacts: { open: "active", dropped: "left" },
  deals: { open: "new", done: "won", dropped: "lost", "in-talks": "in_talks" },
  invoices: { open: "draft", waiting: "issued", done: "issued", dropped: "void" },
  quotes: { open: "draft", waiting: "sent", done: "accepted", dropped: "void" },
  credit_notes: { open: "draft", waiting: "issued", done: "issued", dropped: "void" },
  receipts: { open: "draft", waiting: "issued", done: "issued", dropped: "void" },
  expenses: { open: "open", waiting: "open", done: "open", dropped: "void" },
  subscriptions: { open: "active", waiting: "active", done: "cancelled", dropped: "cancelled" },
};

/** The old name of a changed field, by kind first, then for every kind. */
const FIELDS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "": {
    owner: "looks_after",
    party: "client",
    waitingOn: "waiting_on",
    sensitive: "private",
    team: "shared",
    confirmed: "suggested",
    repeat: "repeat_every",
    due: "due",
    title: "what",
    amount: "amount",
    alsoOn: "with",
    attendees: "attending",
    where: "place",
    reason: "why",
    from: "promised_in",
    promisedTo: "promised_to",
    role: "job",
    members: "people",
    startsOn: "starts",
    renewsOn: "renews",
    billableHours: "hours",
    reimbursement: "payback",
    billingCycle: "cycle",
  },
  clients: { title: "name", category: "type" },
  contacts: { title: "name" },
  projects: { title: "name", owner: "lead", due: "target", category: "campaign" },
  milestones: { title: "name" },
  deals: { title: "name", owner: "keeper", due: "expected" },
  tasks: { owner: "owner", category: "type" },
  invoices: { amount: "typed_total", tax: "typed_tax", date: "issued" },
  quotes: { amount: "typed_total", tax: "typed_tax", date: "dated", due: "valid_until" },
  credit_notes: { date: "issued" },
  receipts: { date: "dated" },
  expenses: { date: "bought", party: "supplier" },
  subscriptions: { due: "renews" },
};
const snake = (text: string) => text.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
const fieldNamed = (kind: string, old: string) =>
  FIELDS[kind]?.[old] ?? FIELDS[""]![old] ?? snake(old);

const WORDS: Readonly<Record<string, string>> = {
  true: "yes",
  false: "no",
  obligation: "promise",
  prospect: "client",
  campaign: "yes",
  "every week": "week",
  "every 7 days": "week",
  "every 14 days": "2 weeks",
  "every month": "month",
  "every quarter": "quarter",
  "every year": "year",
};
const bare = (text: string) => (text.startsWith("person:") ? text.slice("person:".length) : text);
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The old log kept what a person was shown (`₹47,200.00`, `C-1`, `person:rhea`); a Space's history
 * keeps the value itself. Undefined when the words don't come back to one exact value.
 */
const valueOf = (input: {
  readonly field: Field;
  readonly text: string | null;
  readonly currency: string;
  readonly byKey: ReadonlyMap<string, string>;
  readonly moment: (ms: number) => string;
}): Raw | undefined => {
  const { field, text } = input;
  if (text === null) return null;
  switch (field.ty.t) {
    case "text":
      return text;
    case "file":
      return text;
    case "texts":
      return text.split(", ");
    case "person":
      return bare(text);
    case "people":
      return text.split(", ").map(bare);
    case "link":
      return input.byKey.get(text);
    case "num": {
      const number = Number(text);
      return text.trim() === "" || !Number.isFinite(number) ? undefined : number;
    }
    case "money": {
      const read = parseAmount(text, input.currency, true);
      return "money" in read && read.money.currency === input.currency
        ? read.money.minor
        : undefined;
    }
    case "date": {
      if (DAY.test(text)) return text;
      const ms = Date.parse(text);
      if (Number.isNaN(ms)) return undefined;
      const at = input.moment(ms);
      // A day without a time was kept as that day's last moment.
      return field.ty.time && !at.endsWith("T23:59") ? at : at.slice(0, 10);
    }
    case "choice": {
      const word = WORDS[text] ?? text;
      return field.d.of?.map(String).includes(word) === true ? word : undefined;
    }
    default:
      return undefined;
  }
};

type Entry = {
  /** Where it goes among all records' entries: its time, never before its record's last one. */
  readonly order: number;
  readonly old: number;
  readonly id: string;
  readonly kind: string;
  readonly rev: number;
  readonly at: number;
  readonly by: string;
  readonly via: string;
  readonly op: "add" | "edit" | "move" | "reverse";
  readonly was: Readonly<Record<string, Raw>>;
  readonly became: Readonly<Record<string, Raw>>;
};
export type OldHistory = {
  readonly entries: ReadonlyArray<Entry>;
  readonly revs: ReadonlyMap<string, number>;
  readonly fromOldChanges: number;
  /** Changed values whose words don't come back to one exact value; the kept rows hold the words. */
  readonly wordsOnly: number;
};

const whoOf = (kind: string, id: string | null) =>
  id === null || kind === "system" ? "" : kind === "agent" ? `agent:${id}` : id;

/** Every record's history, in the order it happened across the company, before anything is written. */
export const planHistory = Effect.fn("SpaceMovein.planHistory")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly c: C;
  readonly catalog: Catalog;
  readonly brought: BroughtOver;
  /** Old entries that hold words from outside the company. */
  readonly marks: ReadonlyMap<string, string>;
}) {
  const sql = yield* SqlClient.SqlClient;
  const { brought, catalog, c } = input;
  const moment = momentIn(brought.zone);
  const old = Map.groupBy(
    yield* sql<{
      seq: number;
      recordId: string;
      at: number;
      actorKind: string;
      actorId: string | null;
      via: string;
      fields: string;
    }>`SELECT seq, record_id AS "recordId", at, actor_kind AS "actorKind", actor_id AS "actorId",
        via, fields_json AS fields
      FROM avalon_record_changes WHERE org_id = ${input.orgId} ORDER BY seq`,
    (row) => row.recordId,
  );
  const byKey = new Map(
    brought.records.flatMap((one) =>
      one.from.key !== null && brought.idOf.get(one.from.recordId) === one.id
        ? [[one.from.key, one.id] as const]
        : [],
    ),
  );
  const entries: Array<Entry> = [];
  const revs = new Map<string, number>();
  let fromOldChanges = 0;
  let wordsOnly = 0;
  for (const rec of brought.records) {
    const table = catalog.get(rec.kind)!;
    const fields = c.kinds[rec.kind]!.fields;
    let order = 0;
    let rev = 0;
    const put = (one: Omit<Entry, "order" | "id" | "kind" | "rev">) => {
      order = Math.max(order, one.at);
      rev += 1;
      entries.push({ ...one, order, id: rec.id, kind: rec.kind, rev });
    };
    // The one record an old entry became carries its log; the parts made from it start their own.
    const log =
      rec.from.key !== null && brought.idOf.get(rec.from.recordId) === rec.id
        ? (old.get(rec.from.recordId) ?? [])
        : [];
    const named = new Set(
      log.flatMap((change) =>
        Option.getOrElse(decodeDiffs(change.fields), () => []).map((diff) =>
          fieldNamed(rec.kind, diff.field),
        ),
      ),
    );
    for (const [index, change] of log.entries()) {
      const was: Record<string, Raw> = {};
      const became: Record<string, Raw> = {};
      // The mark on outside words holds through what the history says was written, so a marked
      // record's first entry says all of it, with what the old log never named.
      if (index === 0 && input.marks.has(rec.from.recordId))
        for (const column of table.live.values()) {
          const value = rec.cells[column.name] ?? null;
          if (value !== null && !named.has(column.name)) became[String(column.field)] = value;
        }
      for (const diff of Option.getOrElse(decodeDiffs(change.fields), () => [])) {
        if (diff.field === "state" || diff.field === "stage") {
          const stage = (text: string | null) =>
            text === null ? null : (STAGES[rec.kind]?.[text] ?? text);
          const [from, to] = [stage(diff.from), stage(diff.to)];
          if (from === to) continue;
          if (from !== null) was.stage = from;
          if (to !== null) became.stage = to;
          continue;
        }
        const name = fieldNamed(rec.kind, diff.field);
        const field = fields[name];
        const column = table.live.get(name);
        if (field === undefined || column === undefined) {
          wordsOnly += 1;
          continue;
        }
        const read = (text: string | null) => {
          // "Confirmed" is the other way round here: a kept entry is no longer suggested.
          const said = diff.field === "confirmed" && text !== null ? String(text !== "true") : text;
          return valueOf({
            field,
            text: said,
            currency: rec.currency ?? brought.home,
            byKey,
            moment,
          });
        };
        const [from, to] = [read(diff.from), read(diff.to)];
        if (from === undefined || to === undefined) wordsOnly += 1;
        if (from !== undefined) was[String(column.field)] = from;
        if (to !== undefined) became[String(column.field)] = to;
      }
      put({
        old: change.seq,
        at: change.at,
        by: whoOf(change.actorKind, change.actorId),
        via: change.via,
        op: index === 0 ? "add" : "stage" in became ? "move" : "edit",
        was,
        became,
      });
      fromOldChanges += 1;
    }
    if (log.length === 0) {
      const became: Record<string, Raw> = rec.stage === null ? {} : { stage: rec.stage };
      for (const column of table.live.values()) {
        const value = rec.cells[column.name] ?? null;
        if (value !== null) became[String(column.field)] = value;
      }
      put({
        old: 0,
        at: rec.from.addedAt,
        by: rec.from.addedBy ?? "",
        via: "movein",
        op: "add",
        was: {},
        became,
      });
    }
    if (rec.reversed)
      put({
        old: Number.MAX_SAFE_INTEGER,
        at: rec.from.changedAt,
        // No one is named where nobody wrote down who took it back.
        by: rec.from.takenBackBy ?? "",
        via: "movein",
        op: "reverse",
        was: {},
        became: {},
      });
    revs.set(rec.id, rev);
  }
  entries.sort((a, b) => a.order - b.order || a.old - b.old);
  // Two of one record at the same moment keep their own order.
  const seen = new Map<string, number>();
  for (const one of entries) {
    if (one.rev !== (seen.get(one.id) ?? 0) + 1)
      throw new Error(`The history of ${one.id} came out of order.`);
    seen.set(one.id, one.rev);
  }
  return { entries, revs, fromOldChanges, wordsOnly } satisfies OldHistory;
});

export const writeHistory = Effect.fn("SpaceMovein.writeHistory")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly definition: number;
  readonly catalog: Catalog;
  readonly rids: ReadonlyMap<string, number>;
  readonly history: OldHistory;
}) {
  const sql = yield* SqlClient.SqlClient;
  for (const one of input.history.entries)
    yield* sql`INSERT INTO avalon_engine_changes
        (org_id, kind, rid, rev, at, by_id, via, op, definition, was, became)
      VALUES (${input.orgId}, ${input.catalog.get(one.kind)!.kind}, ${input.rids.get(one.id)!},
        ${one.rev}, ${one.at}, ${one.by}, ${one.via}, ${one.op}, ${input.definition},
        ${encodeJson(one.was)}, ${encodeJson(one.became)})`;
});
