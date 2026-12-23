import {
  AvalonChatError,
  type AvalonEngineHistoryEntry,
  type AvalonEngineHistoryInput,
  type AvalonEngineHistoryPage,
  type AvalonEngineUndoInput,
  type AvalonEngineUndoOffer,
  type AvalonEngineUndoResult,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { eyes, find, kindOfId } from "../engine.ts";
import { companyFacts } from "../service/companyFacts.ts";
import { loadSightRecords, stateFromLoader } from "../live/sight.ts";
import { isPausedFor } from "../service/pageBuilder.ts";
import { rightsOf } from "../service/rights.ts";
import type { SpaceAsker } from "../service/SpaceEngine.ts";
import { readCatalog } from "../store/catalog.ts";
import { openViewer, type Held, type Viewer } from "../store/viewer.ts";
import type { Cmd } from "../types.ts";
import { seenChanges, underOf, type SeenChange } from "./changes.ts";
import { requestKey } from "../store/requestKey.ts";
import {
  buildHistoryEntry,
  collectHistoryRefs,
  planUndo,
  type HistoryLookup,
  type UndoPlan,
} from "./describe.ts";
import { whoMay, whyNot } from "./whyNot.ts";

const WrittenJson = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      id: Schema.String,
      kind: Schema.String,
      rev: Schema.Number,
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

/** What an Undo's commands do, as rights name it. */
const actsOf = (commands: ReadonlyArray<Cmd>) =>
  commands.slice(0, 1).map((command) => (command.do === "move" ? command.by : command.do));

/** A plan's own reason, with who may do it when this person may not. */
const refusedWords = Effect.fnUntraced(function* (
  one: SpaceAsker,
  viewer: Viewer,
  about: Held["row"],
  plan: Extract<UndoPlan, { readonly ok: false }>,
) {
  return plan.acts === undefined
    ? plan.say
    : `${plan.say} ${yield* whoMay(one, viewer.c, about.id, plan.acts)} can.`;
});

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
    do {
      const wanted = ask.limit - lines.length;
      const found = yield* seenChanges(viewer, about, { under, before, limit: wanted });
      const refs = collectHistoryRefs(viewer.c, found.items);
      const [titles, people, files, wakeups, keys] = yield* Effect.all([
        viewer.titles(refs.records),
        one.people([...refs.people]),
        one.store.files(one.org, [...refs.files]),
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
      };
      for (const item of found.items) {
        const entry = buildHistoryEntry({ c: viewer.c, who: one.who, ...item, lookup });
        // A blank that became another kind of blank reads as no change, so the next one takes its place.
        if (entry !== undefined) lines.push({ ...item, entry });
      }
      left = found.left - found.items.length;
      some = found.items.length > 0;
      if (some) before = found.items.at(-1)!.change.seq;
    } while (some && lines.length < ask.limit && left > 0);
    return { lines, left, before };
  });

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
          return { company, viewer, about: about.row, latest, ...page };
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
    const { company, viewer, about, latest, lines, left, before } = found;

    let undo: AvalonEngineUndoOffer | undefined;
    if (input.before === undefined) {
      const nowMs = yield* Clock.currentTimeMillis;
      const plan = planUndo({ c: company.c, who: one.who, row: about, latest, nowMs });
      const paused = isPausedFor(company, about.kind);
      if (plan.ok) {
        if (paused !== undefined) {
          undo = {
            seq: plan.seq,
            until: plan.until,
            allowed: false,
            why: `${paused} is paused, so nothing in it changes until an owner turns it back on.`,
          };
        } else {
          const dry = yield* one.store.act(one.org, one.who, {
            requestId: `dry-undo:${about.id}:${plan.seq}`,
            via: `undo:${plan.seq}`,
            commands: plan.commands,
            dry: true,
          });
          undo =
            "ok" in dry
              ? { seq: plan.seq, until: plan.until, allowed: true }
              : {
                  seq: plan.seq,
                  until: plan.until,
                  allowed: false,
                  why: yield* whyNot(one, viewer, about, actsOf(plan.commands), dry),
                };
        }
      } else if (plan.isMine && plan.withinWindow) {
        undo = {
          seq: plan.seq,
          until: plan.until,
          allowed: false,
          why: yield* refusedWords(one, viewer, about, plan),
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
      wrote,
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

    const { company, viewer, about, latest } = found;
    const paused = isPausedFor(company, about.kind);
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
      requestedSeq: input.seq,
    });
    if (!plan.ok)
      return {
        _tag: "refused",
        reason: plan.reason,
        say: yield* refusedWords(one, viewer, about, plan),
      } satisfies AvalonEngineUndoResult;

    const outcome = yield* one.store.act(one.org, one.who, {
      requestId: input.requestId,
      via: `undo:${plan.seq}`,
      commands: plan.commands,
    });
    if ("ok" in outcome)
      return {
        _tag: "undone",
        seq: outcome.seq,
        wrote: outcome.wrote.map(({ id, kind, rev }) => ({ id, kind, rev })),
        say: plan.say,
      } satisfies AvalonEngineUndoResult;
    return {
      _tag: "refused",
      reason: "ask" in outcome ? "rule" : refusalReasonOf(outcome.rule),
      say: yield* whyNot(one, viewer, about, actsOf(plan.commands), outcome),
    } satisfies AvalonEngineUndoResult;
  });

  return { history, undo };
};
