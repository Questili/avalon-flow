import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import type {
  AvalonEngineHistoryEntry,
  AvalonEngineHistoryInput,
  AvalonEngineHistoryPage,
  AvalonEngineUndoInput,
  AvalonEngineUndoOffer,
  AvalonEngineUndoResult,
} from "@t3tools/contracts/avalonEngineHistory";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { eyes, find, kindOfId, nextDay, nextTo } from "../engine.ts";
import type { Rec } from "../reader.ts";
import type { Change, Cmd, Outcome, RawRow } from "../types.ts";
import { companyFacts } from "../service/companyFacts.ts";
import { loadSightRecords, stateFromLoader } from "../live/sight.ts";
import { isPausedFor } from "../service/lists.ts";
import { rightsOf } from "../service/rights.ts";
import { alsoUnmatched, takingMatches } from "../service/payment.ts";
import type { SpaceAsker } from "../service/SpaceEngine.ts";
import { SOME_STAY, toldOf } from "../service/told.ts";
import { readCatalog } from "../store/catalog.ts";
import { filesNamedFor } from "../store/held.ts";
import { openViewer, type Held, type Viewer } from "../store/viewer.ts";
import { seenChanges, underOf, type SeenChange } from "./changes.ts";
import { requestKey } from "../store/requestKey.ts";
import {
  buildHistoryEntry,
  collectHistoryRefs,
  planUndo,
  type HistoryLookup,
  type UndoPlan,
} from "./describe.ts";
import { removedUnder } from "./removed.ts";
import { ownersOf } from "../service/pickNone.ts";
import { staysWords, whyNot } from "./whyNot.ts";

const WrittenJson = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      id: Schema.String,
      kind: Schema.String,
      rev: Schema.Number,
      unseen: Schema.optionalKey(Schema.Literal(true)),
    }),
  ),
);
const decodeWritten = Schema.decodeUnknownEffect(WrittenJson);

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

const notTheirs = new AvalonChatError({ reason: "not_found", message: "You can't open this." });

type UndoRefusalReason = Extract<AvalonEngineUndoResult, { readonly _tag: "refused" }>["reason"];

const refusalReasonOf = (rule: string): UndoRefusalReason => {
  switch (rule) {
    case "rev":
      return "superseded";
    case "role":
      return "not_allowed";
    case "posted":
    case "reversed":
      return "posted";
    case "paused":
      return "paused";
    default:
      return "rule";
  }
};

/** A plan's own reason, with who can when this person may not. */
const refusedWords = Effect.fnUntraced(function* (
  one: SpaceAsker,
  plan: Extract<UndoPlan, { readonly ok: false }>,
) {
  return plan.ownerCan ? `${plan.say} ${yield* ownersOf(one)} can.` : plan.say;
});

/** What a step added by itself, and how much of it can still go with the step. */
interface Brought {
  readonly goes: ReadonlyArray<Cmd>;
  readonly stays: ReadonlyArray<string>;
  /** Whether it added something this person can't open, which stays without them. */
  readonly unseen: boolean;
}
const ALONE: Brought = { goes: [], stays: [], unseen: false };

type Line = SeenChange & { readonly entry: AvalonEngineHistoryEntry };

export const resolveWakeups = Effect.fn("SpaceHistory.wakeups")(function* (
  orgId: string,
  ids: ReadonlyArray<string>,
) {
  if (ids.length === 0)
    return new Map<string, { readonly agentId: string; readonly name: string }>();
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ wakeupId: string; agentId: string; name: string }>`
    SELECT w.wakeup_id AS "wakeupId", w.agent_id AS "agentId",
      COALESCE(a.display_name, w.agent_id) AS name
    FROM avalon_wakeups w
    LEFT JOIN avalon_agents a ON a.org_id = w.org_id AND a.agent_id = w.agent_id
    WHERE w.org_id = ${orgId} AND ${sql.in("w.wakeup_id", ids)}`;
  return new Map(rows.map((row) => [row.wakeupId, { agentId: row.agentId, name: row.name }]));
});

export const resolveKeys = Effect.fn("SpaceHistory.keys")(function* (
  orgId: string,
  ids: ReadonlyArray<string>,
) {
  if (ids.length === 0) return new Map<string, string>();
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ id: string; label: string }>`
    SELECT session_id AS id, label FROM avalon_tasks_keys
    WHERE org_id = ${orgId} AND ${sql.in("session_id", ids)}`;
  return new Map(rows.map((row) => [row.id, row.label.trim() || "Coding agent"]));
});

/**
 * Record history ("What happened") and server-side Undo for one company's Spaces. Everything is
 * read through `openViewer`, so hidden records and fields never appear, get counted or hold up an Undo.
 */
export const makeSpaceHistory = () => {
  /** The newest lines this person can read, and how many earlier ones there are. */
  const linesOf = Effect.fn("SpaceHistory.lines")(function* (
    viewer: Viewer,
    one: SpaceAsker,
    about: Held,
    ask: { readonly under: boolean; readonly before?: number | undefined; readonly limit: number },
  ) {
    const lines: Array<Line> = [];
    let before = ask.before;
    let left = 0;
    let some = false;
    const under = yield* underOf(viewer, about, ask.under);
    const removed = ask.under ? yield* removedUnder(viewer, one.org, about) : [];
    do {
      const wanted = ask.limit - lines.length;
      const found = yield* seenChanges(viewer, about, { under, removed, before, limit: wanted });
      const refs = collectHistoryRefs(viewer.c, found.items);
      const [titles, people, files, wakeups, keys] = yield* Effect.all([
        viewer.titles(refs.records),
        one.people([...refs.people]),
        filesNamedFor(one.org, one.who, [...refs.files]),
        resolveWakeups(one.org, [...refs.wakeups]),
        resolveKeys(one.org, [...refs.keys]),
      ]);
      const lookup: HistoryLookup = {
        titles,
        people,
        files,
        wakeups,
        keys,
        home: viewer.home,
        locale: viewer.locale,
      };
      for (const item of found.items) {
        const entry = buildHistoryEntry({
          c: viewer.c,
          who: one.who,
          about: about.row.id,
          ...item,
          lookup,
        });
        // A blank that became another kind of blank reads as no change, so the next one takes its place.
        if (entry !== undefined) lines.push({ ...item, entry });
      }
      left = found.left - found.items.length;
      some = found.items.length > 0;
      if (some) before = found.items.at(-1)!.change.seq;
    } while (some && lines.length < ask.limit && left > 0);
    return { lines, left, before };
  });

  /**
   * What the move behind this change added by itself, of what else its request wrote: what an add
   * brings is what was posted on it in the same save, such as a payment on a bill. Of a record
   * this person can't open only that there is one is told, and only once they undo the step.
   */
  const broughtBy = Effect.fn("SpaceHistory.broughtBy")(function* (
    viewer: Viewer,
    one: SpaceAsker,
    about: RawRow,
    latest: Change | undefined,
  ) {
    const kind = viewer.c.kinds[about.kind];
    if ((latest?.op !== "move" && latest?.op !== "add") || kind === undefined) return ALONE;
    const sql = yield* SqlClient.SqlClient;
    const asks = yield* sql<{ wrote: string }>`SELECT wrote FROM avalon_engine_requests
      WHERE at = ${latest.at} AND org_id = ${one.org} AND seq >= ${latest.seq} ORDER BY seq LIMIT 1`;
    const wrote = asks[0] === undefined ? [] : yield* decodeWritten(asks[0].wrote);
    if (!wrote.some((item) => item.id === about.id)) return ALONE;
    const isMove = latest.op === "move";
    const links = isMove
      ? Object.values(kind.makes)
      : Object.values(viewer.c.kinds).flatMap(({ d, name, fields }) =>
          d.posted
            ? Object.values(fields).flatMap(({ ty, name: link }) =>
                ty.t === "link" && ty.to === about.kind ? [{ kind: name, link }] : [],
              )
            : [],
        );
    const as = { f: about.cells as Rec["f"] };
    const repeats = isMove && kind.repeat?.every !== undefined;
    const isNext = repeats ? nextTo(kind, as) : () => false;
    const goes: Array<Cmd> = [];
    const stays: Array<string> = [];
    let unseen = false;
    for (const [name, some] of Map.groupBy(
      wrote.filter((item) => item.id !== about.id),
      (item) => item.kind,
    )) {
      if (!(isMove && name === about.kind) && !links.some((made) => made.kind === name)) continue;
      const added = new Map(some.map((item) => [item.id, item.rev]));
      const sources =
        repeats && name === about.kind
          ? yield* sql<{
              id: string;
              repeat_of: string;
            }>`SELECT i.id, i.repeat_of FROM avalon_engine_ids i
            JOIN avalon_engine_changes c ON c.org_id = i.org_id AND c.rid = i.rid AND c.op = 'add'
            WHERE i.org_id = ${one.org} AND i.repeat_of IS NOT NULL
              AND c.seq > ${latest.seq}
              AND ${sql.in("i.id", [...added.keys()])}`
          : [];
      const origin = new Map(sources.map((row) => [row.id, row.repeat_of]));
      const hasRecordedRepeat =
        origin.size > 0 ||
        (repeats &&
          name === about.kind &&
          (yield* sql`SELECT 1 FROM avalon_engine_ids
            WHERE org_id = ${one.org} AND repeat_of = ${about.id} LIMIT 1`).length > 0);
      const isAsAdded = (row: RawRow) => row.rev === added.get(row.id);
      const isMade = (row: RawRow) =>
        links.some(
          ({ kind: to, link }) => to === name && link !== undefined && row.cells[link] === about.id,
        ) ||
        (name === about.kind &&
          repeats &&
          // Older hosts kept no source. Once any row in this save or for this record carries repeat_of, only an exact match counts.
          (hasRecordedRepeat
            ? origin.get(row.id) === about.id
            : isAsAdded(row)
              ? isNext({ f: row.cells as Rec["f"] })
              : row.cells[kind.repeat!.on] === nextDay(kind, as)));
      const open = yield* viewer.rows(name, { ids: [...added.keys()] });
      const isOpen = new Set(open.map(({ row }) => row.id));
      const shut = [...added.keys()].filter((id) => !isOpen.has(id));
      if (!one.who.owner && !unseen && shut.length > 0) {
        const owner = yield* openViewer(
          { ...one, who: { ...one.who, owner: true } },
          yield* one.store.company(one.org),
        );
        unseen = (yield* owner.rows(name, { ids: shut })).some(({ row }) => isMade(row));
      }
      for (const { row } of open) {
        if (!isMade(row)) continue;
        if (isAsAdded(row)) goes.push({ do: "reverse", id: row.id });
        else stays.push(row.id);
      }
    }
    return { goes, stays, unseen } satisfies Brought;
  });

  /** The commands to try in turn: with all the step added, then the step alone, and what that leaves. */
  const triesOf = (plan: Extract<UndoPlan, { readonly ok: true }>, brought: Brought) => [
    ...(brought.goes.length === 0
      ? []
      : [
          {
            // A record can't be removed while another still links to it.
            commands: plan.commands.some((cmd) => cmd.do === "reverse")
              ? [...brought.goes, ...plan.commands]
              : [...plan.commands, ...brought.goes],
            stays: brought.stays,
          },
        ]),
    {
      commands: plan.commands,
      stays: [
        ...brought.stays,
        ...brought.goes.flatMap((cmd) => (cmd.do === "reverse" ? [cmd.id] : [])),
      ],
    },
  ];

  /** A record as this person sees it with what they can read of its past, in one picture of the tables. */
  const reading = Effect.fn("SpaceHistory.reading")(function* (
    one: SpaceAsker,
    ask: {
      readonly record: string;
      readonly under: boolean;
      readonly before?: number | undefined;
      readonly limit: number;
    },
  ) {
    const sql = yield* SqlClient.SqlClient;
    const company = yield* one.store.company(one.org);
    return yield* NodeSqliteClient.readOnly(
      sql.withTransaction(
        Effect.gen(function* () {
          const viewer = yield* openViewer(one, company);
          const [about] = yield* viewer.rows(kindOfId(ask.record), { ids: [ask.record] });
          if (about === undefined) return undefined;
          const page = yield* linesOf(viewer, one, about, ask);
          const latest =
            ask.before === undefined
              ? (yield* linesOf(viewer, one, about, { under: false, limit: 1 })).lines[0]?.change
              : undefined;
          const superseded =
            !one.who.owner &&
            latest !== undefined &&
            (yield* sql`SELECT 1 FROM avalon_engine_changes WHERE org_id = ${one.org} AND rid = ${about.rid} AND seq > ${latest.seq} AND owner_only = 1 AND by_id <> ${one.who.id} LIMIT 1`)
              .length > 0;
          const brought = yield* broughtBy(viewer, one, about.row, latest);
          return { company, viewer, about: about.row, latest, superseded, brought, ...page };
        }),
      ),
    );
  });

  const history = Effect.fn("SpaceHistory.history")(function* (
    one: SpaceAsker,
    input: AvalonEngineHistoryInput,
  ) {
    const found = yield* reading(one, {
      record: input.record,
      under: input.under !== false,
      before: input.before,
      limit: Math.min(MAX_LIMIT, Math.max(1, Math.trunc(input.limit ?? DEFAULT_LIMIT))),
    });
    if (found === undefined) return yield* notTheirs;
    const { company, viewer, about, latest, superseded, brought, lines, left, before } = found;

    let undo: AvalonEngineUndoOffer | undefined;
    if (input.before === undefined) {
      const nowMs = yield* Clock.currentTimeMillis;
      const plan = planUndo({ c: company.c, who: one.who, row: about, latest, nowMs, superseded });
      const paused = isPausedFor(company, one.who, about.kind);
      if (plan.ok) {
        if (paused !== undefined) {
          undo = {
            seq: plan.seq,
            until: plan.until,
            allowed: false,
            why: `${paused} is paused, so nothing in it changes until an owner turns it back on.`,
          };
        } else {
          let dry: Outcome | undefined;
          for (const { commands } of triesOf(plan, brought)) {
            dry = yield* takingMatches(one, commands, (now) =>
              one.store.act(one.org, one.who, {
                requestId: `dry-undo:${about.id}:${plan.seq}`,
                via: `undo:${plan.seq}`,
                commands: now,
                dry: true,
              }),
            );
            if ("ok" in dry) break;
          }
          undo =
            dry === undefined || "ok" in dry
              ? { seq: plan.seq, until: plan.until, allowed: true }
              : {
                  seq: plan.seq,
                  until: plan.until,
                  allowed: false,
                  why: yield* whyNot(one, viewer, about, dry),
                };
        }
      } else if (plan.isMine && plan.withinWindow) {
        undo = {
          seq: plan.seq,
          until: plan.until,
          allowed: false,
          why: yield* refusedWords(one, plan),
        };
      }
    }

    return {
      record: about.id,
      entries: lines.map((line) => line.entry),
      ...(left > 0 && before !== undefined ? { next: before, older: left } : {}),
      ...(undo === undefined ? {} : { undo }),
    } satisfies AvalonEngineHistoryPage;
  });

  /** What this person's own Undo already answered under this request, if it was about this record. */
  const answered = Effect.fn("SpaceHistory.answered")(function* (
    one: SpaceAsker,
    input: AvalonEngineUndoInput,
  ) {
    const sql = yield* SqlClient.SqlClient;
    const [prior] = yield* sql<{ seq: number; wrote: string }>`
      SELECT r.seq, r.wrote FROM avalon_engine_requests r
      JOIN avalon_engine_changes c ON c.org_id = r.org_id AND c.seq = r.seq
      WHERE r.org_id = ${one.org} AND r.request_id = ${requestKey(one.who.id, "undo", input.requestId)}
        AND c.by_id = ${one.who.id} AND c.via LIKE 'undo:%'`;
    if (prior === undefined) return undefined;
    const wrote = yield* decodeWritten(prior.wrote);
    if (!wrote.some((item) => item.id === input.record)) return undefined;
    return {
      _tag: "undone",
      seq: prior.seq,
      wrote: toldOf(wrote),
      say: "Undid last change.",
    } satisfies AvalonEngineUndoResult;
  });

  /** Whether a reversed record, which nobody can open any more, would still be this person's to reverse. */
  const wouldOpen = Effect.fn("SpaceHistory.wouldOpen")(function* (one: SpaceAsker, id: string) {
    const { c } = yield* one.store.company(one.org);
    const kind = kindOfId(id);
    if (c.kinds[kind] === undefined || !rightsOf(c, one.who).may(kind, "reverse")) return false;
    const loader = yield* loadSightRecords(one.org, c, yield* readCatalog(one.org), [id]);
    const state = stateFromLoader(c, loader, one.today, one.now, yield* companyFacts(one.org));
    const rec = find(state, id);
    const { see } = eyes(c, state, one.who);
    return rec?.undone !== undefined && (see === undefined || see(rec));
  });

  const undo = Effect.fn("SpaceHistory.undo")(function* (
    one: SpaceAsker,
    input: AvalonEngineUndoInput,
  ) {
    const found = yield* reading(one, { record: input.record, under: false, limit: 1 });
    const before = yield* answered(one, input);
    if (found === undefined)
      return before !== undefined && (yield* wouldOpen(one, input.record))
        ? before
        : yield* notTheirs;
    if (before !== undefined) return before;

    const { company, viewer, about, latest, superseded, brought } = found;
    const paused = isPausedFor(company, one.who, about.kind);
    if (paused !== undefined) {
      return {
        _tag: "refused",
        reason: "paused",
        say: `${paused} is paused, so nothing in it changes until an owner turns it back on.`,
      } satisfies AvalonEngineUndoResult;
    }

    const nowMs = yield* Clock.currentTimeMillis;
    const plan = planUndo({
      c: company.c,
      who: one.who,
      row: about,
      latest,
      nowMs,
      superseded,
      requestedSeq: input.seq,
    });
    if (!plan.ok)
      return {
        _tag: "refused",
        reason: plan.reason,
        say: yield* refusedWords(one, plan),
      } satisfies AvalonEngineUndoResult;

    let refused: Exclude<Outcome, { readonly ok: true }> | undefined;
    for (const { commands, stays } of triesOf(plan, brought)) {
      const outcome = yield* takingMatches(one, commands, (now) =>
        one.store.act(one.org, one.who, {
          requestId: input.requestId,
          via: `undo:${plan.seq}`,
          commands: now,
        }),
      );
      if ("ok" in outcome) {
        const also = alsoUnmatched(commands, outcome.wrote);
        return {
          _tag: "undone",
          seq: outcome.seq,
          wrote: toldOf(outcome.wrote).map(({ id, kind, rev }) => ({ id, kind, rev })),
          say: also === undefined ? plan.say : `${plan.say} ${also}`,
          ...(stays.length === 0 ? {} : { stays: yield* staysWords(viewer, stays) }),
          ...(brought.unseen ? { stayed: SOME_STAY } : {}),
        } satisfies AvalonEngineUndoResult;
      }
      refused = outcome;
    }
    return {
      _tag: "refused",
      reason: "no" in refused! ? refusalReasonOf(refused.rule) : "rule",
      say: yield* whyNot(one, viewer, about, refused!),
    } satisfies AvalonEngineUndoResult;
  });

  /** Whether taking back this save of theirs leaves something it added where they can't open it. */
  const leavesUnseen = Effect.fn("SpaceHistory.leavesUnseen")(function* (
    one: SpaceAsker,
    seq: number,
    records: ReadonlyArray<string>,
  ) {
    if (one.who.owner) return false;
    for (const record of new Set(records)) {
      const found = yield* reading(one, { record, under: false, limit: 1 });
      const { latest } = found ?? {};
      // A save answers with its last number, and each change it made has one up to that.
      if (latest?.by === one.who.id && latest.seq <= seq && found!.brought.unseen) return true;
    }
    return false;
  });

  return { history, undo, leavesUnseen };
};
