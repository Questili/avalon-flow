import {
  KIN_PULSE_URGENT,
  type KinOpenRead,
  type KinOpenRow,
  type KinOrgId,
  type KinPersonId,
  type KinWaitingItem,
  kinChatWaiting,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { openBatchesFor } from "../bills/openBatches.ts";
import { waitingFor } from "../chat/KinChatService.ts";
import * as KinPulse from "../pulse/KinPulse.ts";
import { liveHolds } from "../pulse/holds.ts";
import { screenFacts } from "../pulse/people.ts";
import type { PulseReadResult, SharedPulseBasis } from "../pulse/sharedBasis.ts";
import { iso, type SensedFact } from "../pulse/senses/shared.ts";
import { validZone } from "../triggers/quietHold.ts";
import { dayIn, timeIn } from "../work/money.ts";
import { endOfDay, fieldDateAt, ownerZone } from "../work/recordRows.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { recordOfWait, waitKey } from "../spaceEngine/waits/facts.ts";
import { readMySpaceWaits } from "../spaceEngine/waits/query.ts";

/**
 * Everything open for one person, built at read time from the reads that already exist: the
 * pulse's facts, what waits on them in chats, and what waits on them in Spaces. Nothing is stored;
 * every visibility rule is the source's own.
 */

const ROW_CAP = 200;
const CHUNK = 500;

export type OpenViewer = {
  readonly personId: KinPersonId;
  /** From `ownerLevel`: the owner and co-owners see every fact. */
  readonly ownerLevel: boolean;
};

/** Why an open waiting row no longer counts: its card's approval, send or question settled. */
export type WaitingSettled = "approval_not_live" | "send_not_open" | "question_settled";

/** The person's day end: the start of tomorrow in their zone, or the company's. */
export const dayEndFor = Effect.fn("KinOpen.dayEnd")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  at: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ zone: string | null }>`SELECT time_zone AS zone FROM kin_people
    WHERE org_id = ${orgId} AND person_id = ${personId} ORDER BY person_id`;
  const zone = validZone(row?.zone) ?? (yield* ownerZone(orgId));
  return endOfDay(dayIn(at, zone), zone) + 1;
});

/** Of these open waiting rows, the ones whose card settled another way, and how. */
const settledWaiting = Effect.fn("KinOpen.settledWaiting")(function* (
  orgId: KinOrgId,
  at: number,
  items: ReadonlyArray<KinWaitingItem>,
) {
  const sql = yield* SqlClient.SqlClient;
  const withWidget = items.filter(
    (
      item,
    ): item is KinWaitingItem & { readonly widgetId: NonNullable<KinWaitingItem["widgetId"]> } =>
      item.widgetId !== null,
  );
  const settled = new Map<string, WaitingSettled>();
  for (let start = 0; start < withWidget.length; start += CHUNK) {
    const chunk = withWidget.slice(start, start + CHUNK);
    const ids = chunk.map((item) => item.waitingId);
    const widgetIds = [...new Set(chunk.map((item) => item.widgetId))];
    for (const row of yield* sql<{ waitingId: string; reason: WaitingSettled | null }>`WITH
        q_by_widget(widget_id, state) AS (
          SELECT q.widget_id, q.state FROM kin_questions q
            WHERE q.org_id = ${orgId} AND q.widget_id IS NOT NULL
              AND q.widget_id IN ${sql.in(widgetIds)}
          UNION ALL
          SELECT q.raise_widget_id, q.state FROM kin_questions q
            WHERE q.org_id = ${orgId} AND q.raise_widget_id IS NOT NULL
              AND q.raise_widget_id IN ${sql.in(widgetIds)}
        ),
        q_settled(widget_id) AS (
          SELECT widget_id FROM q_by_widget
            GROUP BY widget_id
            HAVING MAX(CASE WHEN state = 'open' THEN 1 ELSE 0 END) = 0
        )
      SELECT
        w.waiting_id AS "waitingId",
        CASE
          WHEN w.reason = 'approval' AND NOT EXISTS (SELECT 1 FROM kin_pending_actions pa
            WHERE pa.org_id = w.org_id AND pa.action_id = json_extract(g.state_json, '$.actionId')
              AND pa.state = 'awaiting_approval' AND pa.expires_at > ${at}) THEN 'approval_not_live'
          WHEN EXISTS (SELECT 1 FROM kin_connection_asks ca WHERE ca.org_id = w.org_id
            AND ca.widget_id = w.widget_id AND ca.state <> 'open') THEN 'send_not_open'
          WHEN qs.widget_id IS NOT NULL
            THEN 'question_settled'
        END AS reason
      FROM kin_waiting w
      LEFT JOIN kin_widgets g ON g.org_id = w.org_id AND g.widget_id = w.widget_id
      LEFT JOIN q_settled qs ON qs.widget_id = w.widget_id
      WHERE w.org_id = ${orgId} AND w.waiting_id IN ${sql.in(ids)}
        AND w.widget_id IS NOT NULL
      ORDER BY w.waiting_id`)
      if (row.reason !== null) settled.set(row.waitingId, row.reason);
  }
  return settled;
});

const waitingWithSettled = Effect.fn("KinOpen.waitingWithSettled")(function* (
  orgId: KinOrgId,
  personId: OpenViewer["personId"],
  at: number,
) {
  const waiting = (yield* waitingFor({ _tag: "person", orgId, personId }, { others: true })).filter(
    kinChatWaiting,
  );
  return { waiting, settled: yield* settledWaiting(orgId, at, waiting) };
});

export const openWaiting = Effect.fn("KinOpen.openWaiting")(function* (
  orgId: KinOrgId,
  personId: OpenViewer["personId"],
  at: number,
) {
  const { waiting, settled } = yield* waitingWithSettled(orgId, personId, at);
  return waiting.filter((item) => !settled.has(item.waitingId));
});

type PreloadedOpenSources = {
  readonly basis: SharedPulseBasis;
  readonly pulse: PulseReadResult;
};

/**
 * Each source as read for this viewer, before it becomes rows: what the list is built from, and
 * what the shadow compares against today's client composition.
 */
export const sources = Effect.fn("KinOpen.sources")(function* (input: {
  readonly orgId: KinOrgId;
  readonly viewer: OpenViewer;
  readonly at: number;
  readonly acceptSenses?: ReadonlyArray<string> | undefined;
  /** What a tick already sensed (`KinPulse.lastTick`), instead of sensing again. */
  readonly sensed?: ReadonlyArray<SensedFact> | undefined;
  readonly preloaded?: PreloadedOpenSources | undefined;
}) {
  const { orgId, viewer, at, preloaded } = input;
  const holds = preloaded?.basis.holds ?? (yield* liveHolds(orgId, at));
  const pulse =
    preloaded !== undefined && input.sensed === undefined
      ? preloaded.pulse
      : yield* KinPulse.read({
          personId: viewer.personId,
          holds,
          orgId,
          at,
          sensed: input.sensed,
          ownerLevel: preloaded?.basis.ownerLevel,
          viewer: viewer.ownerLevel
            ? { _tag: "owner" }
            : { _tag: "people", people: [viewer.personId] },
          includeHandled: true,
          excludeOverflow: !input.acceptSenses?.includes("sense_overflow"),
          limit: "all",
        });
  const facts = screenFacts(pulse.facts, input.acceptSenses);
  const waiting = yield* waitingWithSettled(orgId, viewer.personId, at);
  const sql = yield* SqlClient.SqlClient;
  const [personRow] = yield* sql<{ zone: string | null }>`SELECT time_zone AS zone FROM kin_people
    WHERE org_id = ${orgId} AND person_id = ${viewer.personId} LIMIT 1`;
  const zone = validZone(personRow?.zone) ?? (yield* ownerZone(orgId));
  const store = yield* spaceStore();
  const who = yield* store.who(orgId, { id: viewer.personId, owner: viewer.ownerLevel });
  const spaceWaits = yield* readMySpaceWaits({
    orgId,
    who,
    moment: timeIn(at, zone).slice(0, 16),
    holds,
  });
  // What waits on them has a row of its own, so the pulse's fact about it is not a second one.
  const listed = new Set(
    spaceWaits.items.map((one) => recordOfWait(waitKey({ ...one, id: one.recordId }))),
  );
  return {
    facts: facts.filter((fact) => fact.handled === null && !listed.has(recordOfWait(fact.key))),
    ...waiting,
    spaceWaits,
    billBatches: viewer.ownerLevel ? yield* openBatchesFor(orgId, viewer.personId) : [],
    zone,
  };
});
export type OpenSources = Effect.Success<ReturnType<typeof sources>>;

/**
 * The list from its sources: every row counted, `cap` of them sent, in Needs you's order. Past the
 * cap facts are cut first: hundreds about other people's work must not push out what waits on them.
 */
export const rowsOf = (from: OpenSources, at: number, cap = ROW_CAP): KinOpenRead => {
  const ranked: Array<{ readonly rank: number; readonly at: number; readonly row: KinOpenRow }> =
    [];
  for (const fact of from.facts) {
    const urgent = KIN_PULSE_URGENT.has(fact.sense);
    ranked.push({
      rank: fact.family === "money" ? 2 : urgent ? 0 : 1,
      at: DateTime.toEpochMillis(fact.since),
      row: { id: `fact:${fact.key}`, late: urgent, item: { _tag: "fact", fact } },
    });
  }
  let waiting = 0;
  let others = 0;
  for (const item of from.waiting) {
    if (from.settled.has(item.waitingId)) continue;
    // Someone else's, to look at only: listed last, and counted as nobody's need here.
    if (item.waitsFor === undefined) waiting += 1;
    else others += 1;
    ranked.push({
      rank: item.waitsFor === undefined ? 5 : 7,
      at: DateTime.toEpochMillis(DateTime.makeUnsafe(item.createdAt)),
      row: {
        id: `waiting:${item.waitingId}`,
        late: false,
        item: { _tag: "waiting", waiting: item },
      },
    });
  }
  for (const wait of from.spaceWaits.items) {
    const dueMs =
      wait.by === undefined ? Number.MAX_SAFE_INTEGER : fieldDateAt(wait.by, from.zone).at;
    ranked.push({
      rank: wait.late ? 3 : 5,
      at: dueMs,
      row: {
        id: `space:${wait.recordId}:${wait.wait}`,
        late: wait.late,
        item: { _tag: "spaceWait", wait },
      },
    });
  }
  for (const batch of from.billBatches)
    ranked.push({
      rank: 5,
      at: batch.addedAt,
      row: {
        id: `bills:${batch.batchId}`,
        late: false,
        item: {
          _tag: "billBatch",
          batchId: batch.batchId,
          addedAt: DateTime.formatIso(DateTime.makeUnsafe(batch.addedAt)),
          bills: batch.bills,
        },
      },
    });
  ranked.sort(
    (a, b) =>
      a.rank - b.rank || a.at - b.at || (a.row.id < b.row.id ? -1 : a.row.id > b.row.id ? 1 : 0),
  );
  const isFact = (one: (typeof ranked)[number]) => one.row.item._tag === "fact";
  let factRoom = cap - ranked.filter((one) => !isFact(one)).length;
  const sent = ranked.filter((one) => !isFact(one) || factRoom-- > 0).slice(0, cap);
  return {
    asOf: iso(at),
    counts: {
      needsYou: ranked.length - others,
      waiting,
      // A client that finds this absent asks a call that is gone.
      tasks: 0,
      ...(from.spaceWaits.total === 0
        ? {}
        : { spaceWaits: from.spaceWaits.total, spaces: from.spaceWaits.bySpace }),
      ...(from.billBatches.length === 0 ? {} : { billBatches: from.billBatches.length }),
    },
    rows: sent.map((one) => one.row),
  };
};

/** Everything open for one person as of `at`, from one read-only transaction. */
export const compute = Effect.fn("KinOpen.compute")(function* (input: {
  readonly orgId: KinOrgId;
  readonly viewer: OpenViewer;
  readonly at: number;
  readonly rowCap?: number | undefined;
  readonly acceptSenses?: ReadonlyArray<string> | undefined;
  readonly sensed?: ReadonlyArray<SensedFact> | undefined;
  readonly basis?: SharedPulseBasis | undefined;
  readonly reusedTick?:
    | { readonly at: number; readonly facts: ReadonlyArray<SensedFact> }
    | undefined;
}) {
  const sql = yield* SqlClient.SqlClient;
  const { basis, reusedTick } = input;
  // Resolve shared org-wide work outside the per-viewer transaction so cooperative yields never hold one.
  const preloaded: PreloadedOpenSources | undefined =
    basis === undefined
      ? undefined
      : {
          basis,
          pulse: yield* basis.pulseRead({
            personId: input.viewer.personId,
            ownerLevel: input.viewer.ownerLevel,
            includeHandled: true,
            excludeOverflow: !input.acceptSenses?.includes("sense_overflow"),
            limit: "all",
            reusedTick,
          }),
        };
  const at = reusedTick?.at ?? basis?.at ?? input.at;
  const from = yield* sql
    .withTransaction(sources({ ...input, at, preloaded }))
    .pipe(NodeSqliteClient.readOnly);
  return rowsOf(from, at, input.rowCap);
});
