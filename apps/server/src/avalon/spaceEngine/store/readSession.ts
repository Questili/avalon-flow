import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { topAggs } from "../engine.ts";
import type { C, Node } from "../lang.ts";
import type { PreparedPass } from "../sql.ts";
import type { Who } from "../types.ts";
import { readInTurn } from "./readTurns.ts";

/** Per-request read state: one read-only snapshot, shared lookups, and temp tables dropped on exit. */
export interface ActiveReadSession {
  readonly cache: Map<string, unknown>;
  /** By whom they were worked out for (`passesOf`): one person's hold only what that person sees. */
  readonly passes: Map<string, Map<string, PreparedPass>>;
  readonly tables: Array<string>;
  /**
   * What each list and figure of this read asks of a kind, once whoever draws it has said. Null
   * when it reads a few records or figures, for which nothing is worth working out beforehand.
   */
  readonly uses: Map<string, Array<Node | undefined>> | null;
}

export const personKey = ({ id, owner, roles }: Who) => JSON.stringify([id, owner, roles]);
export const passesOf = ({ passes }: ActiveReadSession, who: Who) => {
  const key = personKey(who);
  const had = passes.get(key);
  if (had) return had;
  const none = new Map<string, PreparedPass>();
  passes.set(key, none);
  return none;
};

export const CurrentReadSession = Context.Reference<ActiveReadSession | undefined>(
  "t3/avalon/spaceEngine/store/CurrentReadSession",
  { defaultValue: () => undefined },
);

/**
 * Runs a multi-query read (such as drawing a Space page) inside one read-only SQLite snapshot so
 * repeated reads of the same kind can materialize its computed values once and drop them on exit.
 */
export const withReadSession = <A, E, R>(
  sql: SqlClient.SqlClient,
  org: string,
  effect: Effect.Effect<A, E, R>,
  few = false,
): Effect.Effect<A, E | SqlError.SqlError, R> =>
  Effect.flatMap(CurrentReadSession, (existing) => {
    if (existing !== undefined) return effect;
    const session: ActiveReadSession = {
      cache: new Map(),
      passes: new Map(),
      tables: [],
      uses: few ? null : new Map(),
    };
    const cleanup = Effect.forEach(
      session.tables,
      (table) => sql.unsafe(`DROP TABLE IF EXISTS temp.${table}`).pipe(Effect.ignore),
      { discard: true },
    );
    return readInTurn(
      sql,
      org,
      Effect.provideService(effect, CurrentReadSession, session).pipe(Effect.ensuring(cleanup)),
    );
  });

/** Works something out once for everything one session reads, each time when there is none. */
export const onceInSession = <A, E, R>(key: string, read: Effect.Effect<A, E, R>) =>
  Effect.flatMap(CurrentReadSession, (session): Effect.Effect<A, E, R> => {
    if (session === undefined) return read;
    if (session.cache.has(key)) return Effect.succeed(session.cache.get(key) as A);
    return Effect.tap(read, (found) => Effect.sync(() => session.cache.set(key, found)));
  });

const walkOwn = (node: Node, visit: (n: Node) => void): void => {
  visit(node);
  switch (node.op) {
    case "and":
    case "or":
    case "bin":
    case "cmp":
    case "has":
    case "days":
    case "workdays":
    case "add_workdays":
    case "workhours":
    case "add_workhours":
      walkOwn(node.a, visit);
      walkOwn(node.b, visit);
      break;
    case "not":
    case "round":
    case "blank":
    case "state_of":
    case "days_in":
    case "in":
      walkOwn(node.a, visit);
      break;
    case "if":
      walkOwn(node.c, visit);
      walkOwn(node.a, visit);
      walkOwn(node.b, visit);
      break;
  }
};

export type SharedPassPlan = {
  readonly values: ReadonlyArray<string>;
  readonly fields: ReadonlyArray<string>;
};

const plans = new WeakMap<C, ReadonlyMap<string, SharedPassPlan>>();

/**
 * Kinds touched by several lists or figures whose filters, sorts, totals, or figures depend on
 * child aggregates. Keeps only the columns those lists and figures read so the temp table is lean.
 */
export const sharedPassPlans = (c: C): ReadonlyMap<string, SharedPassPlan> => {
  const had = plans.get(c);
  if (had) return had;
  const touches = new Map<string, number>();
  const valRefs = new Map<string, Set<string>>();
  const fldRefs = new Map<string, Set<string>>();
  const touch = (kind: string) => touches.set(kind, (touches.get(kind) ?? 0) + 1);
  const addVal = (kind: string, name: string | undefined) => {
    if (!name || !c.kinds[kind]?.values[name]) return;
    let set = valRefs.get(kind);
    if (!set) valRefs.set(kind, (set = new Set()));
    set.add(name);
  };
  const addFld = (kind: string, name: string | undefined) => {
    if (!name || !c.kinds[kind]?.fields[name]) return;
    let set = fldRefs.get(kind);
    if (!set) fldRefs.set(kind, (set = new Set()));
    set.add(name);
  };
  const addCurLink = (kind: string, ty: Node["ty"] | undefined) => {
    if (ty?.t !== "money" || !ty.cur.startsWith("@") || ty.cur.length <= 1) return;
    const first = ty.cur.slice(1).split(".")[0];
    if (first) addFld(kind, first);
  };
  const scanNode = (kind: string, node: Node | undefined) => {
    if (!node) return;
    addCurLink(kind, node.ty);
    walkOwn(node, (n) => {
      if (n.op === "value" && n.kind === kind) addVal(kind, n.name);
      else if (n.op === "field" && n.kind === kind) addFld(kind, n.name);
    });
  };
  for (const list of c.lists) {
    touch(list.kind);
    scanNode(list.kind, list.where);
    addVal(list.kind, list.sort);
    addFld(list.kind, list.sort);
    addVal(list.kind, list.total);
    addFld(list.kind, list.total);
    if (list.total) {
      const k = c.kinds[list.kind]!;
      addCurLink(list.kind, (k.values[list.total]?.node ?? k.fields[list.total])?.ty);
    }
  }
  for (const figure of Object.values(c.figures)) {
    for (const agg of topAggs(figure.node)) {
      touch(agg.kind);
      scanNode(agg.kind, agg.item);
      scanNode(agg.kind, agg.where);
      scanNode(agg.kind, agg.on);
    }
  }
  const out = new Map<string, SharedPassPlan>();
  for (const [kind, names] of valRefs) {
    if ((touches.get(kind) ?? 0) < 2) continue;
    const values = c.kinds[kind]!.values;
    const seen = new Set<string>();
    let hasChildAgg = false;
    const visit = (name: string) => {
      if (seen.has(name)) return;
      seen.add(name);
      const node = values[name]?.node;
      if (!node) return;
      walkOwn(node, (n) => {
        if (n.op === "agg" && n.link !== undefined) hasChildAgg = true;
        else if (n.op === "value" && n.kind === kind) visit(n.name);
      });
    };
    for (const name of names) visit(name);
    if (hasChildAgg) out.set(kind, { values: [...names], fields: [...(fldRefs.get(kind) ?? [])] });
  }
  plans.set(c, out);
  return out;
};
