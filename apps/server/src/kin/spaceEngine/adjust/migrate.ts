import type { KinEngineAdjustImpact } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";

import { problem, type ProblemLine } from "../build/body.ts";
import type { NeedsLook } from "../build/card.ts";
import { fieldWord, manyOf, oneOf } from "../build/words.ts";
import type { CKind } from "../lang.ts";
import { labelOf } from "../service/words.ts";
import type { Cmd, Company, RawRow, Source, SpaceStore, Who } from "../types.ts";
import type { PlannedChoiceMove, PlannedStageMove, RewriteResult } from "./rewrite.ts";

/** Saved on a draft made by Settings so check, publish card, and publish know where records move. */
export type AdjustPlan = {
  readonly stageMoves: ReadonlyArray<PlannedStageMove>;
  readonly choiceMoves: ReadonlyArray<PlannedChoiceMove>;
  readonly removedStages: ReadonlyArray<{ readonly kind: string; readonly stage: string }>;
  readonly removedChoices: ReadonlyArray<{
    readonly kind: string;
    readonly field: string;
    readonly value: string;
  }>;
  readonly summary: ReadonlyArray<string>;
};

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

/** Shortest sequence of moves from `from` to `to` that don't require extra fields to be typed. */
export function findMovePath(
  kind: CKind,
  from: string,
  to: string,
  row?: RawRow,
): ReadonlyArray<string> | undefined {
  if (from === to) return [];
  const moves = Object.entries(kind.d.moves ?? {});
  const usable = (move: NonNullable<CKind["d"]["moves"]>[string]) => {
    const asks = move.asks ?? [];
    if (asks.length === 0) return true;
    if (row === undefined) return false;
    return asks.every((field) => row.cells[field] !== undefined && row.cells[field] !== null);
  };

  const visited = new Set<string>([from]);
  const queue: Array<{ readonly stage: string; readonly path: ReadonlyArray<string> }> = [
    { stage: from, path: [] },
  ];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const [moveId, move] of moves) {
      if (!move.from.includes(current.stage)) continue;
      if (visited.has(move.to)) continue;
      if (!usable(move)) continue;
      const next = [...current.path, moveId];
      if (move.to === to) return next;
      visited.add(move.to);
      queue.push({ stage: move.to, path: next });
    }
  }
  return undefined;
}

const allMatchingRows = Effect.fn("SpaceAdjust.matchingRows")(function* (
  store: SpaceStore,
  orgId: string,
  who: Who,
  kind: string,
  field: string,
  value: string,
): Effect.fn.Return<ReadonlyArray<RawRow>, SqlError> {
  const out: Array<RawRow> = [];
  let cursor: string | undefined;
  for (;;) {
    const page = yield* store.list(orgId, who, {
      kind,
      filters: [{ name: field, is: [value] }],
      size: 200,
      ...(cursor === undefined ? {} : { cursor }),
    });
    if (page === undefined || page.rows.length === 0) break;
    out.push(...page.rows);
    if (page.next === undefined) break;
    cursor = page.next;
  }
  return out;
});

const countMatching = Effect.fn("SpaceAdjust.countMatching")(function* (
  store: SpaceStore,
  orgId: string,
  who: Who,
  kind: string,
  field: string,
  value: string,
): Effect.fn.Return<number, SqlError> {
  const found = yield* store.list(orgId, who, {
    kind,
    filters: [{ name: field, is: [value] }],
    size: 1,
  });
  return found?.count ?? 0;
});

/** Builds atomic engine commands to move records out of removed stages and choices. */
export const buildMigrationCommands = Effect.fn("SpaceAdjust.buildCommands")(function* (deps: {
  readonly store: SpaceStore;
  readonly orgId: string;
  readonly who: Who;
  readonly company: Company;
  readonly plan: AdjustPlan;
}): Effect.fn.Return<
  | { readonly ok: true; readonly commands: ReadonlyArray<Cmd>; readonly records: number }
  | { readonly ok: false; readonly say: string },
  SqlError
> {
  const { store, orgId, who, company, plan } = deps;
  const commands: Array<Cmd> = [];
  const touched = new Set<string>();

  for (const move of plan.stageMoves) {
    const cKind = company.c.kinds[move.kind];
    if (cKind === undefined) continue;
    const rows = yield* allMatchingRows(store, orgId, who, move.kind, "stage", move.from);
    for (const row of rows) {
      const path = findMovePath(cKind, move.from, move.to, row);
      if (path === undefined) {
        const fromLabel = labelOf(
          move.from,
          cKind.d.stages?.[move.from] as { words?: unknown } | undefined,
        );
        const toLabel = labelOf(
          move.to,
          cKind.d.stages?.[move.to] as { words?: unknown } | undefined,
        );
        return {
          ok: false as const,
          say: `Records at “${fromLabel}” can't move automatically to “${toLabel}”. Pick another step.`,
        };
      }
      for (const by of path) commands.push({ do: "move", id: row.id, by });
      touched.add(row.id);
    }
  }

  for (const move of plan.choiceMoves) {
    const cKind = company.c.kinds[move.kind];
    if (cKind === undefined) continue;
    const rows = yield* allMatchingRows(store, orgId, who, move.kind, move.field, move.from);
    if (rows.length > 0 && cKind.d.posted) {
      return {
        ok: false as const,
        say: `${rows.length} posted ${plural(rows.length, oneOf(company.c.def, move.kind), manyOf(company.c.def, move.kind))} use “${move.from}” and can't be changed.`,
      };
    }
    for (const row of rows) {
      commands.push({ do: "edit", id: row.id, with: { [move.field]: move.to } });
      touched.add(row.id);
    }
  }

  return { ok: true as const, commands, records: touched.size };
});

/** Runs (or dry-runs) the planned record moves through the real engine rules. */
export const runMigration = Effect.fn("SpaceAdjust.runMigration")(function* (deps: {
  readonly store: SpaceStore;
  readonly orgId: string;
  readonly who: Who;
  readonly company: Company;
  readonly plan: AdjustPlan;
  readonly requestId: string;
  readonly dry: boolean;
}): Effect.fn.Return<
  { readonly ok: true; readonly moved: number } | { readonly ok: false; readonly say: string },
  SqlError
> {
  const built = yield* buildMigrationCommands(deps);
  if (!built.ok) return built;
  if (built.commands.length === 0) return { ok: true as const, moved: 0 };
  const outcome = yield* deps.store.act(deps.orgId, deps.who, {
    requestId: deps.requestId,
    via: "adjust",
    commands: built.commands,
    dry: deps.dry,
  });
  if ("ok" in outcome) return { ok: true as const, moved: built.records };
  if ("ask" in outcome)
    return {
      ok: false as const,
      say: "Moving those records would look like a duplicate already kept here.",
    };
  return { ok: false as const, say: outcome.no };
});

/** Summarizes what a settings change means for records currently in the Space. */
export const assessImpact = Effect.fn("SpaceAdjust.assessImpact")(function* (deps: {
  readonly store: SpaceStore;
  readonly orgId: string;
  readonly who: Who;
  readonly company: Company;
  readonly space: string;
  readonly rewrite: RewriteResult;
}): Effect.fn.Return<
  {
    readonly impact: ReadonlyArray<KinEngineAdjustImpact>;
    readonly problems: ReadonlyArray<ProblemLine>;
  },
  SqlError
> {
  const { store, orgId, who, company, space, rewrite } = deps;
  const impact: Array<KinEngineAdjustImpact> = [];
  const problems: Array<ProblemLine> = [...rewrite.problems];

  for (const removed of rewrite.removedStages) {
    const cKind = company.c.kinds[removed.kind];
    if (cKind === undefined) continue;
    const count = yield* countMatching(store, orgId, who, removed.kind, "stage", removed.stage);
    if (count === 0) continue;
    const fromLabel = labelOf(
      removed.stage,
      cKind.d.stages?.[removed.stage] as { words?: unknown } | undefined,
    );
    const kindLabel = plural(
      count,
      oneOf(company.c.def, removed.kind),
      manyOf(company.c.def, removed.kind),
    );
    const chosen = rewrite.stageMoves.find(
      (one) => one.kind === removed.kind && one.from === removed.stage,
    );
    if (chosen === undefined) {
      const say = `${count} ${kindLabel} ${count === 1 ? "is" : "are"} at “${fromLabel}”. Pick where ${count === 1 ? "it goes" : "they go"}.`;
      impact.push({ kind: removed.kind, kindLabel, records: count, say, severity: "block" });
      problems.push(problem(`kinds.${removed.kind}.stages.${removed.stage}`, say));
      continue;
    }
    const toLabel = labelOf(
      chosen.to,
      (rewrite.def?.kinds[removed.kind]?.stages?.[chosen.to] ?? cKind.d.stages?.[chosen.to]) as
        | { words?: unknown }
        | undefined,
    );
    const path = findMovePath(cKind, chosen.from, chosen.to);
    if (path === undefined) {
      const say = `${count} ${kindLabel} at “${fromLabel}” can't move directly to “${toLabel}”. Pick another step.`;
      impact.push({ kind: removed.kind, kindLabel, records: count, say, severity: "block" });
      problems.push(problem(`kinds.${removed.kind}.stages.${removed.stage}`, say));
      continue;
    }
    impact.push({
      kind: removed.kind,
      kindLabel,
      records: count,
      say: `${count} ${kindLabel} at “${fromLabel}” will move to “${toLabel}” when you publish.`,
      severity: "move",
    });
  }

  for (const removed of rewrite.removedChoices) {
    const cKind = company.c.kinds[removed.kind];
    if (cKind === undefined) continue;
    const count = yield* countMatching(
      store,
      orgId,
      who,
      removed.kind,
      removed.field,
      removed.value,
    );
    if (count === 0) continue;
    const kindLabel = plural(
      count,
      oneOf(company.c.def, removed.kind),
      manyOf(company.c.def, removed.kind),
    );
    const fLabel = fieldWord(company.c.def, removed.kind, removed.field);
    if (cKind.d.posted) {
      const say = `${count} posted ${kindLabel} use “${removed.value}” for ${fLabel}, so that choice must stay.`;
      impact.push({ kind: removed.kind, kindLabel, records: count, say, severity: "block" });
      problems.push(problem(`kinds.${removed.kind}.fields.${removed.field}`, say));
      continue;
    }
    const chosen = rewrite.choiceMoves.find(
      (one) =>
        one.kind === removed.kind && one.field === removed.field && one.from === removed.value,
    );
    if (chosen === undefined) {
      const say = `${count} ${kindLabel} ${count === 1 ? "has" : "have"} ${fLabel} “${removed.value}”. Pick what ${count === 1 ? "it becomes" : "they become"}.`;
      impact.push({ kind: removed.kind, kindLabel, records: count, say, severity: "block" });
      problems.push(problem(`kinds.${removed.kind}.fields.${removed.field}`, say));
      continue;
    }
    const fieldDef = cKind.fields[removed.field]?.d;
    if (chosen.to === null && fieldDef?.need) {
      const say = `${fLabel} is required on ${manyOf(company.c.def, removed.kind)}, so pick another choice instead of clearing it.`;
      impact.push({ kind: removed.kind, kindLabel, records: count, say, severity: "block" });
      problems.push(problem(`kinds.${removed.kind}.fields.${removed.field}`, say));
      continue;
    }
    impact.push({
      kind: removed.kind,
      kindLabel,
      records: count,
      say:
        chosen.to === null
          ? `${count} ${kindLabel} with ${fLabel} “${removed.value}” will have it cleared when you publish.`
          : `${count} ${kindLabel} with ${fLabel} “${removed.value}” will change to “${chosen.to}” when you publish.`,
      severity: "move",
    });
  }

  // Dry-run planned moves so rule/need_at failures surface before saving the draft.
  if (problems.length === 0 && (rewrite.stageMoves.length > 0 || rewrite.choiceMoves.length > 0)) {
    const plan: AdjustPlan = {
      stageMoves: rewrite.stageMoves,
      choiceMoves: rewrite.choiceMoves,
      removedStages: rewrite.removedStages,
      removedChoices: rewrite.removedChoices,
      summary: rewrite.summary,
    };
    const dry = yield* runMigration({
      store,
      orgId,
      who,
      company,
      plan,
      requestId: `adjust-dry:${space}:${company.definition}`,
      dry: true,
    });
    if (!dry.ok) {
      const firstKind = rewrite.stageMoves[0]?.kind ?? rewrite.choiceMoves[0]?.kind ?? "";
      impact.push({
        kind: firstKind,
        kindLabel: firstKind ? manyOf(company.c.def, firstKind) : "records",
        records: 0,
        say: dry.say,
        severity: "block",
      });
      problems.push(problem(`kinds.${firstKind || space}`, dry.say));
    }
  }

  // Check whether existing records break any changed rule (for example, a tighter limit).
  if (
    problems.length === 0 &&
    rewrite.kind === "meaning" &&
    rewrite.removedStages.length === 0 &&
    rewrite.removedChoices.length === 0
  ) {
    const nextSources: ReadonlyArray<Source> = company.sources.map((one) =>
      one.space === space ? { ...one, version: one.version + 1, body: rewrite.body } : one,
    );
    const misfits = yield* store.misfits(orgId, nextSources);
    for (const misfit of misfits) {
      const kind = misfit.place.split(".")[1] ?? "";
      impact.push({
        kind: kind || space,
        kindLabel: kind && company.c.def.kinds[kind] ? manyOf(company.c.def, kind) : "records",
        records: 0,
        say: misfit.say,
        severity: "warn",
      });
    }
  }

  return { impact, problems };
});

/** Lines for the publish card showing how many live records will move when the owner taps Publish. */
export const migrationNeedsLook = Effect.fn("SpaceAdjust.needsLook")(function* (deps: {
  readonly store: SpaceStore;
  readonly orgId: string;
  readonly who: Who;
  readonly company: Company;
  readonly plan: AdjustPlan;
}): Effect.fn.Return<ReadonlyArray<NeedsLook>, SqlError> {
  const { store, orgId, who, company, plan } = deps;
  const out: Array<NeedsLook> = [];
  for (const move of plan.stageMoves) {
    const cKind = company.c.kinds[move.kind];
    if (cKind === undefined) continue;
    const count = yield* countMatching(store, orgId, who, move.kind, "stage", move.from);
    if (count === 0) continue;
    const fromLabel = labelOf(
      move.from,
      cKind.d.stages?.[move.from] as { words?: unknown } | undefined,
    );
    const toLabel = labelOf(move.to, cKind.d.stages?.[move.to] as { words?: unknown } | undefined);
    out.push({
      kind: move.kind,
      count,
      why: `moving from ${fromLabel} to ${toLabel}`,
    });
  }
  for (const move of plan.choiceMoves) {
    const cKind = company.c.kinds[move.kind];
    if (cKind === undefined) continue;
    const count = yield* countMatching(store, orgId, who, move.kind, move.field, move.from);
    if (count === 0) continue;
    const fLabel = fieldWord(company.c.def, move.kind, move.field);
    out.push({
      kind: move.kind,
      count,
      why:
        move.to === null
          ? `clearing ${fLabel} “${move.from}”`
          : `changing ${fLabel} from “${move.from}” to “${move.to}”`,
    });
  }
  return out;
});
