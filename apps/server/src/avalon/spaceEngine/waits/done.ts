import type { AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { noticeHolder } from "../../pulse/holderNotice.ts";
import { AvalonPushSender } from "../../push/AvalonPushSenderService.ts";
import { shortHash } from "../../shortHash.ts";
import { heardStep } from "../triggers/them.ts";
import { spaceStore } from "../service/SpaceRecords.ts";
import {
  EVERYTHING,
  readDone,
  readLinkedChange,
  readOpenRecords,
  type OpenRecord,
} from "./query.ts";
import { overReminders } from "./reminded.ts";
import { peopleNames } from "../store/titles.ts";
import {
  mayTellNow,
  namesOfTold,
  oneOrSeveral,
  type carrier,
  type Reachable,
  type Told,
} from "./tell.ts";

const encodeRows = Schema.encodeSync(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        id: Schema.String,
        kind: Schema.String,
        addedBy: Schema.String,
        doneBy: Schema.optional(Schema.NullOr(Schema.String)),
      }),
    ),
  ),
);
const encodeIds = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

type Finished = OpenRecord & { readonly doneBy: string | null };

/** Whose change finished it, and undefined when nobody's did, such as when a day passed. */
const finisher = Effect.fn("SpaceWaits.finisher")(function* (
  orgId: AvalonOrgId,
  record: OpenRecord,
  after: number,
  asker: Reachable | undefined,
) {
  const sql = yield* SqlClient.SqlClient;
  const [own] = yield* sql<{ by: string }>`SELECT c.by_id AS "by" FROM avalon_engine_changes c
      JOIN avalon_engine_ids i ON i.rid = c.rid
    WHERE i.org_id = ${orgId} AND i.id = ${record.id} AND c.seq > ${after}
      AND c.op IN ('edit', 'move') ORDER BY c.seq DESC LIMIT 1`;
  if (own !== undefined) return { by: own.by as string | null };
  const linked = yield* readLinkedChange(orgId, record.kind, record.id, after);
  if (linked === undefined || asker === undefined) return undefined;
  // Naming whoever added a record the asker can't open would say that it is there.
  const store = yield* spaceStore();
  const who = yield* store.who(orgId, { id: asker.personId, owner: asker.owner });
  const opens = (yield* store.titles(orgId, who, [linked.id])).has(linked.id);
  return { by: opens ? linked.by : null };
});

/**
 * Tells whoever added a record that it is done, once each time it is finished: not when they did
 * it themselves, not when the Space tells them of that step, and not when they can no longer open it. What was finished before the first sweep
 * is never told, and neither is what an import brought in.
 */
export const sweepDone = Effect.fn("SpaceWaits.sweepDone")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly at: number;
  readonly companyMoment: string;
  readonly people: ReadonlyMap<string, Reachable>;
  readonly by: Effect.Success<ReturnType<typeof carrier>>;
}) {
  const { orgId } = input;
  const moment = input.companyMoment;
  const sql = yield* SqlClient.SqlClient;
  const [cursor] = yield* sql<{ seq: number }>`SELECT last_seq AS seq FROM avalon_engine_wait_cursor
    WHERE org_id = ${orgId}`;
  // Read before the records, so whatever changes meanwhile is looked at again next time.
  const [last] = yield* sql<{ seq: number }>`SELECT COALESCE(MAX(seq), 0) AS seq
    FROM avalon_engine_changes WHERE org_id = ${orgId}`;
  const newest = last?.seq ?? 0;
  const { open, looked, kinds } = yield* readOpenRecords(orgId, moment);
  const tracked = new Map(
    (yield* sql<OpenRecord & { doneSeq: number | null }>`SELECT record_id AS id, kind,
        added_by AS "addedBy", done_seq AS "doneSeq"
      FROM avalon_engine_wait_open WHERE org_id = ${orgId}`).map((row) => [row.id, row]),
  );
  const doneOf = Effect.fnUntraced(function* (records: ReadonlyArray<OpenRecord>) {
    const done = new Set<string>();
    for (const [kind, some] of Map.groupBy(records, (one) => one.kind))
      for (const id of (yield* readDone({
        orgId,
        who: EVERYTHING,
        moment,
        kind,
        ids: some.map((one) => one.id),
      })).keys())
        done.add(id);
    return done;
  });

  const added = [...open.values()].filter((one) => !tracked.has(one.id));
  const reopened = [...tracked.values()].filter((one) => one.doneSeq !== null && open.has(one.id));
  const left = [...tracked.values()].filter(
    (one) => one.doneSeq === null && !open.has(one.id) && looked.has(one.kind),
  );
  const leftDone = yield* doneOf(left);
  const gone = [
    ...left.filter((one) => !leftDone.has(one.id)),
    ...[...tracked.values()].filter((one) => !kinds.has(one.kind)),
  ];
  // Added and finished since the last sweep, so never seen open.
  const quick =
    cursor === undefined
      ? []
      : (yield* sql<OpenRecord>`SELECT i.id, k.name AS kind, c.by_id AS "addedBy"
          FROM avalon_engine_changes c JOIN avalon_engine_ids i ON i.rid = c.rid
            JOIN avalon_engine_kinds k ON k.kind = c.kind
          WHERE c.org_id = ${orgId} AND c.seq > ${cursor.seq} AND c.op = 'add'
            AND c.via NOT GLOB 'import*'`).filter(
          (one) => looked.has(one.kind) && !open.has(one.id) && !tracked.has(one.id),
        );
  const quickDone = yield* doneOf(quick);
  const finished: Array<Finished> = [];
  const settled: Array<OpenRecord> = [...gone];
  const after = cursor?.seq ?? 0;
  for (const one of [
    ...left.filter((row) => leftDone.has(row.id)),
    ...quick.filter((row) => quickDone.has(row.id)),
  ]) {
    settled.push(one);
    const who = yield* finisher(orgId, one, after, input.people.get(one.addedBy));
    // Finished the moment it was added: nobody did anything to tell of.
    if (who === undefined && !tracked.has(one.id)) continue;
    finished.push({ id: one.id, kind: one.kind, addedBy: one.addedBy, doneBy: who?.by ?? null });
  }
  const others = finished.filter(
    (one) => one.doneBy !== one.addedBy && input.people.has(one.addedBy),
  );
  // "Refused" says that it is done, and one line about one thing is enough.
  const heard = yield* heardStep(
    orgId,
    others.map(({ id, kind, addedBy }) => ({ id, kind, person: addedBy })),
  );
  const news = others.filter((one) => !heard.has(one.id));
  const newsIds = new Set(news.map((one) => one.id));
  const dropped = [...gone, ...finished.filter((one) => !newsIds.has(one.id))];

  if (added.length > 0 || reopened.length > 0 || settled.length > 0 || cursor?.seq !== newest)
    yield* sql.withTransaction(
      Effect.gen(function* () {
        if (added.length > 0 || reopened.length > 0)
          yield* sql`INSERT INTO avalon_engine_wait_open (org_id, record_id, kind, added_by)
            SELECT ${orgId}, json_extract(value, '$.id'), json_extract(value, '$.kind'),
              json_extract(value, '$.addedBy')
            FROM json_each(${encodeRows([...added, ...reopened])}) WHERE true
            ON CONFLICT (org_id, record_id) DO UPDATE SET done_seq = NULL, done_by = NULL`;
        if (news.length > 0)
          yield* sql`INSERT INTO avalon_engine_wait_open
              (org_id, record_id, kind, added_by, done_seq, done_by)
            SELECT ${orgId}, json_extract(value, '$.id'), json_extract(value, '$.kind'),
              json_extract(value, '$.addedBy'), ${newest}, json_extract(value, '$.doneBy')
            FROM json_each(${encodeRows(news)}) WHERE true
            ON CONFLICT (org_id, record_id) DO UPDATE SET
              done_seq = excluded.done_seq, done_by = excluded.done_by`;
        if (dropped.length > 0)
          yield* sql`DELETE FROM avalon_engine_wait_open WHERE org_id = ${orgId}
            AND record_id IN (SELECT value FROM json_each(${encodeIds(dropped.map((one) => one.id))}))`;
        yield* sql`INSERT INTO avalon_engine_wait_cursor (org_id, last_seq) VALUES (${orgId}, ${newest})
          ON CONFLICT (org_id) DO UPDATE SET last_seq = MAX(last_seq, excluded.last_seq)`;
      }),
    );
  // A reminder leaves their phone once it is answered, passed on, finished or gone.
  const push = yield* Effect.serviceOption(AvalonPushSender);
  if (Option.isSome(push)) {
    const keys = yield* overReminders(orgId, moment);
    if (keys.length > 0) yield* push.value.settle(orgId, { keys });
  }
  if (input.by === undefined) return 0;
  return yield* tellAskers({ ...input, by: input.by, looked });
});

/** What is finished and not yet told, each person's in one message, when they may be written to. */
const tellAskers = Effect.fn("SpaceWaits.tellAskers")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly at: number;
  readonly companyMoment: string;
  readonly people: ReadonlyMap<string, Reachable>;
  readonly by: NonNullable<Effect.Success<ReturnType<typeof carrier>>>;
  readonly looked: ReadonlyMap<string, ReadonlyArray<string>>;
}) {
  const { orgId } = input;
  const sql = yield* SqlClient.SqlClient;
  const store = yield* spaceStore();
  const waiting = (yield* sql<Finished & { doneSeq: number }>`SELECT record_id AS id, kind,
      added_by AS "addedBy", done_seq AS "doneSeq", done_by AS "doneBy"
    FROM avalon_engine_wait_open WHERE org_id = ${orgId} AND done_seq IS NOT NULL
    ORDER BY done_seq, record_id`).filter((one) => input.looked.has(one.kind));
  let told = 0;
  for (const [id, all] of Map.groupBy(waiting, (one) => one.addedBy)) {
    const person = input.people.get(id);
    if (person !== undefined && !(yield* mayTellNow(orgId, person, input.at))) continue;
    const lines: Array<Told> = [];
    if (person !== undefined) {
      const who = yield* store.who(orgId, { id, owner: person.owner });
      const names = yield* peopleNames(orgId, [...new Set(all.flatMap((one) => one.doneBy ?? []))]);
      for (const [kind, some] of Map.groupBy(all, (one) => one.kind)) {
        // Read as they may, so a record they lost sight of is never said to be done.
        const seen = yield* readDone({
          orgId,
          who,
          moment: input.companyMoment,
          kind,
          ids: some.map((one) => one.id),
        });
        for (const one of some) {
          const record = seen.get(one.id);
          if (record === undefined) continue;
          const by = one.doneBy === null ? undefined : names.get(one.doneBy);
          const place = `${record.title} (${record.spaceName})`;
          const as = (what: string) =>
            by === undefined ? `Done: ${what}.` : `${by} finished ${what}.`;
          const line = by === undefined ? `${place} is done.` : as(place);
          lines.push({ line, as, title: record.title, id: one.id, group: one.doneBy ?? "" });
        }
      }
    }
    // Said and forgotten together, or neither.
    const sent = yield* sql.withTransaction(
      Effect.gen(function* () {
        if (person !== undefined && lines.length > 0) {
          const messageId = yield* noticeHolder({
            orgId,
            personId: person.personId,
            agentId: input.by.agentId,
            body: oneOrSeveral(
              lines,
              (count) => `${count} more you asked for ${count === 1 ? "is" : "are"} done.`,
            ),
            names: namesOfTold(lines),
            key: shortHash(
              ["engine-done", orgId, id, ...all.map((one) => `${one.id}@${one.doneSeq}`)].join(
                "\0",
              ),
              32,
            ),
          });
          if (messageId === undefined) return 0;
        }
        yield* sql`DELETE FROM avalon_engine_wait_open WHERE org_id = ${orgId}
          AND record_id IN (SELECT value FROM json_each(${encodeIds(all.map((one) => one.id))}))`;
        return lines.length;
      }),
    );
    told += sent;
  }
  return told;
});
