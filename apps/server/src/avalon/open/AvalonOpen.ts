import {
  AVALON_PULSE_URGENT,
  type AvalonOpenRead,
  type AvalonOpenRow,
  type AvalonOrgId,
  type AvalonPersonId,
  type AvalonWaitingItem,
  AvalonRecordKey,
  avalonChatWaiting,
  avalonPulseFactRecord,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { waitingFor } from "../chat/AvalonChatService.ts";
import { carriesEntry } from "../connections/ConnectionRows.ts";
import * as AvalonPulse from "../pulse/AvalonPulse.ts";
import { asideRecords, liveHolds, type Hold } from "../pulse/holds.ts";
import { attentionTasks, screenFacts } from "../pulse/people.ts";
import type {
  AttentionTasksResult,
  PulseReadResult,
  SharedPulseBasis,
} from "../pulse/sharedBasis.ts";
import { iso, type SensedFact } from "../pulse/senses/shared.ts";
import { validZone } from "../triggers/quietHold.ts";
import { dayIn, timeIn } from "../work/money.ts";
import { moneyViewer } from "../work/ownerMoney.ts";
import { endOfDay, fieldDateAt, owedInvoices, ownerZone } from "../work/recordRows.ts";
import { viewSees } from "../work/teamView.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { recordOfWait, waitKey } from "../spaceEngine/waits/facts.ts";
import { readMySpaceWaits } from "../spaceEngine/waits/query.ts";

/**
 * Everything open for one person, built at read time from the reads that already exist: the
 * pulse's facts, what waits on them in chats, the tasks Tasks counts under their Needs you, and
 * overdue invoices. Nothing is stored; every visibility rule is the source's own.
 */

const ROW_CAP = 200;
const FACT_CAP = 200;
const CHUNK = 500;

export type OpenViewer = {
  readonly personId: AvalonPersonId;
  /** From `ownerLevel`: the owner and co-owners see every fact. */
  readonly ownerLevel: boolean;
};

/** Why an open waiting row no longer counts: its card's approval, send or question settled. */
export type WaitingSettled = "approval_not_live" | "send_not_open" | "question_settled";

export type NeedsTask = {
  readonly key: string;
  readonly title: string;
  readonly dueAt: number | null;
  readonly dueAllDay: boolean;
  readonly projectTitle: string | null;
  readonly clientTitle: string | null;
  /** A card about it waits on them: that card's row stands for it. */
  readonly card: boolean;
};

/** The person's day end: the start of tomorrow in their zone, or the company's. */
export const dayEndFor = Effect.fn("AvalonOpen.dayEnd")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  at: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ zone: string | null }>`SELECT time_zone AS zone FROM avalon_people
    WHERE org_id = ${orgId} AND person_id = ${personId} ORDER BY person_id`;
  const zone = validZone(row?.zone) ?? (yield* ownerZone(orgId));
  return endOfDay(dayIn(at, zone), zone) + 1;
});

/** The tasks Tasks counts under this viewer's Needs you (`placeMoves`), in Tasks' order. */
const needsTasks = Effect.fn("AvalonOpen.needsTasks")(function* (
  orgId: AvalonOrgId,
  viewer: OpenViewer,
  at: number,
  holds: ReadonlyArray<Hold>,
  preloadedAttention?: AttentionTasksResult,
) {
  const sql = yield* SqlClient.SqlClient;
  const { counted, cards } =
    preloadedAttention ??
    (yield* attentionTasks(orgId, viewer.personId, viewer.ownerLevel, at, holds));
  const byKey = new Map<string, Omit<NeedsTask, "card">>();
  for (let start = 0; start < counted.length; start += CHUNK)
    for (const row of yield* sql<{
      key: string;
      title: string;
      dueAt: number | null;
      dueAllDay: number;
      projectTitle: string | null;
      clientTitle: string | null;
    }>`SELECT r.key, r.title, r.due_at AS "dueAt", r.due_all_day AS "dueAllDay",
        p.title AS "projectTitle", c.title AS "clientTitle"
      FROM avalon_records r
        LEFT JOIN avalon_records p ON p.org_id = r.org_id AND p.record_id = r.project_id
        LEFT JOIN avalon_records c ON c.org_id = r.org_id AND c.record_id = COALESCE(r.party_id, p.party_id)
      WHERE r.org_id = ${orgId}
        AND r.record_id IN ${sql.in(counted.slice(start, start + CHUNK).map((one) => one.row.recordId))}
      ORDER BY r.key`)
      byKey.set(row.key, { ...row, dueAllDay: row.dueAllDay === 1 });
  return counted.flatMap((one): ReadonlyArray<NeedsTask> => {
    const task = byKey.get(one.key);
    return task === undefined ? [] : [{ ...task, card: cards.has(one.row.recordId) }];
  });
});

/** Of these open waiting rows, the ones whose card settled another way, and how. */
const settledWaiting = Effect.fn("AvalonOpen.settledWaiting")(function* (
  orgId: AvalonOrgId,
  at: number,
  items: ReadonlyArray<AvalonWaitingItem>,
) {
  const sql = yield* SqlClient.SqlClient;
  const withWidget = items.filter(
    (
      item,
    ): item is AvalonWaitingItem & {
      readonly widgetId: NonNullable<AvalonWaitingItem["widgetId"]>;
    } => item.widgetId !== null,
  );
  const settled = new Map<string, WaitingSettled>();
  for (let start = 0; start < withWidget.length; start += CHUNK) {
    const chunk = withWidget.slice(start, start + CHUNK);
    const ids = chunk.map((item) => item.waitingId);
    const widgetIds = [...new Set(chunk.map((item) => item.widgetId))];
    for (const row of yield* sql<{ waitingId: string; reason: WaitingSettled | null }>`WITH
        q_by_widget(widget_id, state) AS (
          SELECT q.widget_id, q.state FROM avalon_questions q
            WHERE q.org_id = ${orgId} AND q.widget_id IS NOT NULL
              AND q.widget_id IN ${sql.in(widgetIds)}
          UNION ALL
          SELECT q.raise_widget_id, q.state FROM avalon_questions q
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
          WHEN w.reason = 'approval' AND NOT EXISTS (SELECT 1 FROM avalon_pending_actions pa
            WHERE pa.org_id = w.org_id AND pa.action_id = json_extract(g.state_json, '$.actionId')
              AND pa.state = 'awaiting_approval' AND pa.expires_at > ${at}) THEN 'approval_not_live'
          WHEN EXISTS (SELECT 1 FROM avalon_connection_asks ca WHERE ca.org_id = w.org_id
            AND ca.widget_id = w.widget_id AND (ca.state <> 'open' OR EXISTS (SELECT 1
              FROM avalon_records e WHERE e.org_id = ca.org_id AND e.record_id = ca.entry_record_id
                AND e.state = 'dropped' AND ${carriesEntry(sql, "ca")})))
            THEN 'send_not_open'
          WHEN qs.widget_id IS NOT NULL
            THEN 'question_settled'
        END AS reason
      FROM avalon_waiting w
      LEFT JOIN avalon_widgets g ON g.org_id = w.org_id AND g.widget_id = w.widget_id
      LEFT JOIN q_settled qs ON qs.widget_id = w.widget_id
      WHERE w.org_id = ${orgId} AND w.waiting_id IN ${sql.in(ids)}
        AND w.widget_id IS NOT NULL
      ORDER BY w.waiting_id`)
      if (row.reason !== null) settled.set(row.waitingId, row.reason);
  }
  return settled;
});

/** Overdue invoices this viewer may read, or null when Money is not theirs to read. */
const overdueFor = Effect.fn("AvalonOpen.overdue")(function* (
  orgId: AvalonOrgId,
  viewer: OpenViewer,
  at: number,
  holds: ReadonlyArray<Hold>,
  preloadedOwnerOwed?: Effect.Success<ReturnType<typeof owedInvoices>>,
) {
  const sql = yield* SqlClient.SqlClient;
  const teammate = viewer.ownerLevel
    ? undefined
    : yield* moneyViewer(orgId, viewer.personId).pipe(
        Effect.map((person) => ({ person })),
        Effect.catchIf(
          (error) => error._tag === "AvalonChatError" && error.reason === "not_allowed",
          () => Effect.succeed(null),
        ),
      );
  if (teammate === null) return null;
  const owed =
    viewer.ownerLevel && preloadedOwnerOwed !== undefined
      ? preloadedOwnerOwed
      : yield* owedInvoices({
          orgId,
          now: at,
          ...(teammate?.person === undefined ? {} : { seen: viewSees(sql, [teammate.person]) }),
        });
  const overdue = owed.filter((invoice) => invoice.overdue);
  const aside = yield* asideRecords({
    orgId,
    personId: viewer.personId,
    holds,
    recordIds: overdue.map((invoice) => invoice.recordId),
  });
  return overdue.filter((invoice) => !aside.has(invoice.recordId)).length;
});

const waitingWithSettled = Effect.fn("AvalonOpen.waitingWithSettled")(function* (
  orgId: AvalonOrgId,
  personId: OpenViewer["personId"],
  at: number,
) {
  const waiting = (yield* waitingFor({ _tag: "person", orgId, personId }, { others: true })).filter(
    avalonChatWaiting,
  );
  return { waiting, settled: yield* settledWaiting(orgId, at, waiting) };
});

export const openWaiting = Effect.fn("AvalonOpen.openWaiting")(function* (
  orgId: AvalonOrgId,
  personId: OpenViewer["personId"],
  at: number,
) {
  const { waiting, settled } = yield* waitingWithSettled(orgId, personId, at);
  return waiting.filter((item) => !settled.has(item.waitingId));
});

type PreloadedOpenSources = {
  readonly basis: SharedPulseBasis;
  readonly pulse: PulseReadResult;
  readonly attention: AttentionTasksResult;
  readonly ownerOwed?: Effect.Success<ReturnType<typeof owedInvoices>> | undefined;
};

/**
 * Each source as read for this viewer, before it becomes rows: what the list is built from, and
 * what the shadow compares against today's client composition.
 */
export const sources = Effect.fn("AvalonOpen.sources")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly viewer: OpenViewer;
  readonly at: number;
  readonly acceptSenses?: ReadonlyArray<string> | undefined;
  /** What a tick already sensed (`AvalonPulse.lastTick`), instead of sensing again. */
  readonly sensed?: ReadonlyArray<SensedFact> | undefined;
  readonly preloaded?: PreloadedOpenSources | undefined;
}) {
  const { orgId, viewer, at, preloaded } = input;
  const holds = preloaded?.basis.holds ?? (yield* liveHolds(orgId, at));
  const pulse =
    preloaded !== undefined && input.sensed === undefined
      ? preloaded.pulse
      : yield* AvalonPulse.read({
          personId: viewer.personId,
          holds,
          orgId,
          at,
          sensed: input.sensed,
          shell: preloaded?.basis.shell,
          onDeals: preloaded?.basis.onDeals,
          ownerLevel: preloaded?.basis.ownerLevel,
          viewer: viewer.ownerLevel
            ? { _tag: "owner" }
            : { _tag: "people", people: [viewer.personId] },
          includeHandled: true,
          excludeOverflow: !input.acceptSenses?.includes("sense_overflow"),
          limit: FACT_CAP,
        });
  const facts = screenFacts(pulse.facts, input.acceptSenses);
  // A fact on a record stands for its task, handled or not, as Needs you shows it today.
  const covered = new Set(facts.flatMap((fact) => avalonPulseFactRecord(fact) ?? []));
  const waiting = yield* waitingWithSettled(orgId, viewer.personId, at);
  const sql = yield* SqlClient.SqlClient;
  const [personRow] = yield* sql<{
    zone: string | null;
  }>`SELECT time_zone AS zone FROM avalon_people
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
    covered,
    invoiceFact: facts.some((fact) => fact.key.startsWith("invoice_overdue:")),
    ...waiting,
    tasks: yield* needsTasks(orgId, viewer, at, holds, preloaded?.attention),
    overdue: yield* overdueFor(orgId, viewer, at, holds, preloaded?.ownerOwed),
    spaceWaits,
    zone,
  };
});
export type OpenSources = Effect.Success<ReturnType<typeof sources>>;

/** The list from its sources: every row counted, the first `cap` sent, in Needs you's order. */
export const rowsOf = (from: OpenSources, at: number, cap = ROW_CAP): AvalonOpenRead => {
  const ranked: Array<{ readonly rank: number; readonly at: number; readonly row: AvalonOpenRow }> =
    [];
  for (const fact of from.facts) {
    const urgent = AVALON_PULSE_URGENT.has(fact.sense);
    ranked.push({
      rank: fact.family === "money" ? 2 : urgent ? 0 : 1,
      at: DateTime.toEpochMillis(fact.since),
      row: { id: `fact:${fact.key}`, late: urgent, item: { _tag: "fact", fact } },
    });
  }
  from.tasks.forEach((task, index) => {
    if (from.covered.has(task.key) || task.card) return;
    const late = task.dueAt !== null && task.dueAt < at;
    ranked.push({
      rank: late ? 3 : 6,
      at: index,
      row: {
        id: `task:${task.key}`,
        late,
        item: {
          _tag: "task",
          key: AvalonRecordKey.make(task.key),
          title: task.title,
          ...(task.dueAt === null ? {} : { dueAt: iso(task.dueAt) }),
          ...(task.dueAllDay ? { dueAllDay: true } : {}),
          ...(task.projectTitle === null ? {} : { projectTitle: task.projectTitle }),
          ...(task.clientTitle === null ? {} : { clientTitle: task.clientTitle }),
        },
      },
    });
  });
  if (from.overdue !== null && from.overdue > 0 && !from.invoiceFact)
    ranked.push({
      rank: 4,
      at: 0,
      row: { id: "money:overdue", late: true, item: { _tag: "money", invoices: from.overdue } },
    });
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
  ranked.sort(
    (a, b) =>
      a.rank - b.rank || a.at - b.at || (a.row.id < b.row.id ? -1 : a.row.id > b.row.id ? 1 : 0),
  );
  return {
    asOf: iso(at),
    counts: {
      needsYou: ranked.length - others,
      waiting,
      tasks: from.tasks.length,
      ...(from.spaceWaits.total === 0
        ? {}
        : { spaceWaits: from.spaceWaits.total, spaces: from.spaceWaits.bySpace }),
    },
    rows: ranked.slice(0, cap).map((one) => one.row),
  };
};

/** Everything open for one person as of `at`, from one read-only transaction. */
export const compute = Effect.fn("AvalonOpen.compute")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly viewer: OpenViewer;
  readonly at: number;
  readonly rowCap?: number | undefined;
  readonly acceptSenses?: ReadonlyArray<string> | undefined;
  readonly sensed?: ReadonlyArray<SensedFact> | undefined;
  readonly basis?: SharedPulseBasis | undefined;
  readonly teamSeq?: number | undefined;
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
            limit: FACT_CAP,
            teamSeq: input.teamSeq,
            reusedTick,
          }),
          attention: yield* basis.attention(
            input.viewer.personId,
            input.viewer.ownerLevel,
            input.teamSeq,
          ),
          ownerOwed: input.viewer.ownerLevel ? yield* basis.ownerOwed() : undefined,
        };
  const at = reusedTick?.at ?? basis?.at ?? input.at;
  const from = yield* sql
    .withTransaction(sources({ ...input, at, preloaded }))
    .pipe(NodeSqliteClient.readOnly);
  return rowsOf(from, at, input.rowCap);
});
