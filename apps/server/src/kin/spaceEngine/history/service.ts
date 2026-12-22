import {
  KinChatError,
  KIN_DEFAULT_HOME_CURRENCY,
  type KinEngineHistoryInput,
  type KinEngineHistoryPage,
  type KinEngineUndoInput,
  type KinEngineUndoOffer,
  type KinEngineUndoResult,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { ANY } from "../lang.ts";
import { isPausedFor } from "../service/pageBuilder.ts";
import { rightsOf } from "../service/rights.ts";
import type { SpaceAsker } from "../service/SpaceEngine.ts";
import { requestKey } from "../store/requestKey.ts";
import type { Change, RawRow } from "../types.ts";
import { buildHistoryEntry, collectHistoryRefs, planUndo, type HistoryLookup } from "./describe.ts";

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
const CHILD_LIST_CAP = 200;
const RECENT_UNDOS_CAP = 200;

const notTheirs = new KinChatError({ reason: "not_found", message: "You can't open this." });

type UndoRefusalReason = Extract<KinEngineUndoResult, { readonly _tag: "refused" }>["reason"];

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

/**
 * Record history ("What happened") and server-side Undo for one company's SpaceEngine.
 * Every read goes through `SpaceStore` (`record`, `list`, `history`, `titles`), so hidden records
 * and hidden fields never appear or get counted.
 */
export const makeSpaceHistory = () => {
  const recentUndos = new Map<string, KinEngineUndoResult>();

  const rememberUndo = (key: string, result: KinEngineUndoResult) => {
    recentUndos.set(key, result);
    if (recentUndos.size > RECENT_UNDOS_CAP) {
      const oldest = recentUndos.keys().next().value;
      if (oldest !== undefined) recentUndos.delete(oldest);
    }
  };

  const resolveWakeups = Effect.fn("SpaceHistory.wakeups")(function* (
    orgId: string,
    ids: ReadonlyArray<string>,
  ) {
    if (ids.length === 0)
      return new Map<string, { readonly agentId: string; readonly name: string }>();
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ wakeupId: string; agentId: string; name: string }>`
      SELECT w.wakeup_id AS "wakeupId", w.agent_id AS "agentId",
        COALESCE(a.display_name, w.agent_id) AS name
      FROM kin_wakeups w
      LEFT JOIN kin_agents a ON a.org_id = w.org_id AND a.agent_id = w.agent_id
      WHERE w.org_id = ${orgId} AND ${sql.in("w.wakeup_id", ids)}`;
    return new Map(rows.map((row) => [row.wakeupId, { agentId: row.agentId, name: row.name }]));
  });

  const resolveKeys = Effect.fn("SpaceHistory.keys")(function* (
    orgId: string,
    ids: ReadonlyArray<string>,
  ) {
    if (ids.length === 0) return new Map<string, string>();
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ id: string; label: string }>`
      SELECT session_id AS id, label FROM kin_tasks_keys
      WHERE org_id = ${orgId} AND ${sql.in("session_id", ids)}`;
    return new Map(rows.map((row) => [row.id, row.label.trim() || "Coding agent"]));
  });

  /** Finds records sitting under `about` (direct linked records and parts under them) in viewer sight. */
  const recordsUnder = Effect.fn("SpaceHistory.recordsUnder")(function* (
    one: SpaceAsker,
    about: RawRow,
    company: Effect.Success<ReturnType<SpaceAsker["store"]["company"]>>,
  ) {
    const rights = rightsOf(company.c, one.who);
    const seen = new Set<string>([about.id]);
    const level1: Array<RawRow> = [];

    for (const kind of Object.values(company.c.kinds)) {
      if (!rights.opens(kind.name)) continue;
      const fields = Object.values(kind.fields).filter(
        (field) =>
          (field.ty.t === "link" || field.ty.t === "links") &&
          (field.ty.to === about.kind || field.ty.to === ANY) &&
          rights.reads(kind.name, field.name),
      );
      for (const field of fields) {
        const answer = yield* one.store.list(one.org, one.who, {
          kind: kind.name,
          linked: { field: field.name, to: about.id },
          size: CHILD_LIST_CAP,
        });
        for (const row of answer?.rows ?? []) {
          if (seen.has(row.id)) continue;
          seen.add(row.id);
          level1.push(row);
        }
      }
    }

    const level2: Array<RawRow> = [];
    const partKinds = Object.values(company.c.kinds).filter((kind) => kind.part !== undefined);
    for (const child of level1) {
      for (const partKind of partKinds) {
        if (partKind.part!.to !== child.kind) continue;
        if (!rights.opens(partKind.name) || !rights.reads(partKind.name, partKind.part!.field))
          continue;
        const answer = yield* one.store.list(one.org, one.who, {
          kind: partKind.name,
          linked: { field: partKind.part!.field, to: child.id },
          size: CHILD_LIST_CAP,
        });
        for (const row of answer?.rows ?? []) {
          if (seen.has(row.id)) continue;
          seen.add(row.id);
          level2.push(row);
        }
      }
    }

    return [...level1, ...level2];
  });

  const history = Effect.fn("SpaceHistory.history")(function* (
    one: SpaceAsker,
    input: KinEngineHistoryInput,
  ) {
    const about = yield* one.store.record(one.org, one.who, input.record);
    if (about === undefined) return yield* notTheirs;

    const company = yield* one.store.company(one.org);
    const targets: Array<{ readonly row: RawRow; readonly own: boolean }> = [
      { row: about, own: true },
    ];
    if (input.under !== false) {
      const children = yield* recordsUnder(one, about, company);
      for (const child of children) targets.push({ row: child, own: false });
    }

    let ownRaw: ReadonlyArray<Change> = [];
    const rawItems: Array<{
      readonly row: RawRow;
      readonly own: boolean;
      readonly change: Change;
    }> = [];
    for (const target of targets) {
      const changes = yield* one.store.history(one.org, one.who, target.row.id);
      if (changes === undefined) continue;
      if (target.own) ownRaw = changes;
      for (const change of changes) rawItems.push({ ...target, change });
    }

    rawItems.sort((a, b) => b.change.seq - a.change.seq);

    const refs = collectHistoryRefs(company.c, rawItems);
    const [titles, people, wakeups, keys] = yield* Effect.all([
      one.store.titles(one.org, one.who, [...refs.records]),
      one.people([...refs.people]),
      resolveWakeups(one.org, [...refs.wakeups]),
      resolveKeys(one.org, [...refs.keys]),
    ]);
    const lookup: HistoryLookup = {
      titles,
      people,
      wakeups,
      keys,
      home: one.home ?? KIN_DEFAULT_HOME_CURRENCY,
    };

    const visible = rawItems.flatMap((item) => {
      const entry = buildHistoryEntry({
        c: company.c,
        who: one.who,
        row: item.row,
        own: item.own,
        change: item.change,
        lookup,
      });
      return entry === undefined ? [] : [entry];
    });

    const before = input.before;
    const filtered = before === undefined ? visible : visible.filter((one) => one.seq < before);
    const limit = Math.min(MAX_LIMIT, Math.max(1, Math.trunc(input.limit ?? DEFAULT_LIMIT)));
    const entries = filtered.slice(0, limit);
    const older = filtered.length - entries.length;
    const next = older > 0 ? entries.at(-1)?.seq : undefined;

    let undo: KinEngineUndoOffer | undefined;
    if (before === undefined) {
      const nowMs = yield* Clock.currentTimeMillis;
      const plan = planUndo({
        c: company.c,
        who: one.who,
        row: about,
        latest: ownRaw.at(-1),
        nowMs,
      });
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
                  why: "ask" in dry ? "A similar record already exists." : dry.no,
                };
        }
      } else if (plan.isMine && plan.withinWindow) {
        undo = { seq: plan.seq, until: plan.until, allowed: false, why: plan.say };
      }
    }

    return {
      record: about.id,
      entries,
      ...(next === undefined ? {} : { next }),
      ...(older > 0 ? { older } : {}),
      ...(undo === undefined ? {} : { undo }),
    } satisfies KinEngineHistoryPage;
  });

  const undo = Effect.fn("SpaceHistory.undo")(function* (
    one: SpaceAsker,
    input: KinEngineUndoInput,
  ) {
    const memoKey = `${one.org}/${one.who.id}/${input.requestId}/${input.record}`;
    const held = recentUndos.get(memoKey);
    if (held !== undefined) return held;

    const sql = yield* SqlClient.SqlClient;
    // A retry after reversing a posted record won't find the row open, so check idempotency first
    // scoped strictly to this viewer's own recorded request.
    const [prior] = yield* sql<{ seq: number; wrote: string }>`
      SELECT r.seq, r.wrote FROM kin_engine_requests r
      JOIN kin_engine_changes c ON c.org_id = r.org_id AND c.seq = r.seq
      WHERE r.org_id = ${one.org} AND r.request_id = ${requestKey(one.who.id, "undo", input.requestId)}
        AND c.by_id = ${one.who.id} AND c.via LIKE 'undo:%'`;
    if (prior !== undefined) {
      const wrote = yield* decodeWritten(prior.wrote);
      if (wrote.some((item) => item.id === input.record))
        return {
          _tag: "undone",
          seq: prior.seq,
          wrote,
          say: "Undid last change.",
        } satisfies KinEngineUndoResult;
    }

    const about = yield* one.store.record(one.org, one.who, input.record);
    if (about === undefined) return yield* notTheirs;

    const company = yield* one.store.company(one.org);
    const paused = isPausedFor(company, about.kind);
    if (paused !== undefined) {
      return {
        _tag: "refused",
        reason: "paused",
        say: `${paused} is paused, so nothing in it changes until an owner turns it back on.`,
      } satisfies KinEngineUndoResult;
    }

    const rawChanges = yield* one.store.history(one.org, one.who, about.id);
    if (rawChanges === undefined) return yield* notTheirs;

    const nowMs = yield* Clock.currentTimeMillis;
    const plan = planUndo({
      c: company.c,
      who: one.who,
      row: about,
      latest: rawChanges.at(-1),
      nowMs,
      requestedSeq: input.seq,
    });
    if (!plan.ok)
      return { _tag: "refused", reason: plan.reason, say: plan.say } satisfies KinEngineUndoResult;

    const outcome = yield* one.store.act(one.org, one.who, {
      requestId: input.requestId,
      via: `undo:${plan.seq}`,
      commands: plan.commands,
    });
    if ("ok" in outcome) {
      const result: KinEngineUndoResult = {
        _tag: "undone",
        seq: outcome.seq,
        wrote: outcome.wrote.map(({ id, kind, rev }) => ({ id, kind, rev })),
        say: plan.say,
      };
      rememberUndo(memoKey, result);
      return result;
    }
    if ("ask" in outcome)
      return {
        _tag: "refused",
        reason: "rule",
        say: "A similar record already exists.",
      } satisfies KinEngineUndoResult;
    return {
      _tag: "refused",
      reason: refusalReasonOf(outcome.rule),
      say: outcome.no,
    } satisfies KinEngineUndoResult;
  });

  return { history, undo };
};
