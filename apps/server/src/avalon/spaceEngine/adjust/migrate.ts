import type {
  AvalonEngineAdjustImpact,
  AvalonEngineAdjustKindPatch,
} from "@t3tools/contracts/avalonEngineAdjust";
import * as Effect from "effect/Effect";
import type * as SqlError from "effect/sql/SqlError";

import { problem, type ProblemLine } from "../build/body.ts";
import type { NeedsLook } from "../build/card.ts";
import { fieldWord, listed, manyOf, oneOf } from "../build/words.ts";
import type { CKind, Def } from "../lang.ts";
import { labelOf } from "../service/words.ts";
import type { Company, Moving, RawRow, Source, SpaceStore, Who } from "../types.ts";
import {
  rewriteSpaceBody,
  type PlannedChoiceMove,
  type PlannedStageMove,
  type RewriteResult,
} from "./rewrite.ts";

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
};
/** Nothing when no step or choice goes away. */
export const planOf = (rewrite: AdjustPlan): AdjustPlan | undefined => {
  const { stageMoves, choiceMoves, removedStages, removedChoices } = rewrite;
  return removedStages.length + removedChoices.length === 0
    ? undefined
    : { stageMoves, choiceMoves, removedStages, removedChoices };
};

/** Keep only removals still described by the edited draft, including any destination. */
export function remainingPlan(plan: AdjustPlan, def: Def | undefined): AdjustPlan | undefined {
  // An unreadable intermediate edit can't publish. Reconcile once it parses again.
  if (!def) return plan;
  const stageGone = (kind: string, from: string, to?: string) => {
    const stages = def.kinds[kind]?.stages;
    return (
      stages !== undefined &&
      !Object.hasOwn(stages, from) &&
      (to === undefined || Object.hasOwn(stages, to))
    );
  };
  const choiceGone = (kind: string, field: string, from: string, to?: string | null) => {
    const choice = def.kinds[kind]?.fields[field];
    return (
      choice?.type === "choice" &&
      choice.of !== undefined &&
      !choice.of.includes(from) &&
      (to == null || choice.of.includes(to))
    );
  };
  return planOf({
    stageMoves: plan.stageMoves.filter(({ kind, from, to }) => stageGone(kind, from, to)),
    choiceMoves: plan.choiceMoves.filter(({ kind, field, from, to }) =>
      choiceGone(kind, field, from, to),
    ),
    removedStages: plan.removedStages.filter(({ kind, stage }) => {
      const move = plan.stageMoves.find((one) => one.kind === kind && one.from === stage);
      return stageGone(kind, stage, move?.to);
    }),
    removedChoices: plan.removedChoices.filter(({ kind, field, value }) => {
      const move = plan.choiceMoves.find(
        (one) => one.kind === kind && one.field === field && one.from === value,
      );
      return choiceGone(kind, field, value, move?.to);
    }),
  });
}

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

/** The moves that take a record from one step to another, and what they fill in on the way. */
type Way = { readonly by: ReadonlyArray<string>; readonly fills: ReadonlyArray<string> };

/**
 * The shortest way with nothing on it the owner wasn't asked: no move that asks for a value, waits
 * for a tap or gives a number, and no locked step. Only a single move may fill in fields, since the
 * card says which.
 */
function wayBetween(kind: CKind, from: string, to: string): Way | undefined {
  const numbers = new Set(
    Object.values(kind.fields).flatMap(({ d }) =>
      d.type === "serial" && d.at !== undefined ? [d.at] : [],
    ),
  );
  const moves = Object.entries(kind.d.moves ?? {}).filter(
    ([id, move]) =>
      !move.asks?.length &&
      !move.tap &&
      !numbers.has(id) &&
      kind.d.stages?.[move.to]?.locks !== true,
  );
  const fillsOf = (id: string) => (kind.sets[id] ?? []).map((one) => one.name);
  const direct = moves
    .filter(([, move]) => move.to === to && move.from.includes(from))
    .toSorted(([a], [b]) => fillsOf(a).length - fillsOf(b).length)[0];
  if (direct !== undefined) return { by: [direct[0]], fills: fillsOf(direct[0]) };

  const quiet = moves.filter(([id]) => fillsOf(id).length === 0);
  const seen = new Set([from]);
  const queue: Array<{ readonly stage: string; readonly by: ReadonlyArray<string> }> = [
    { stage: from, by: [] },
  ];
  for (const at of queue)
    for (const [id, move] of quiet) {
      if (seen.has(move.to) || !move.from.includes(at.stage)) continue;
      const by = [...at.by, id];
      if (move.to === to) return { by, fills: [] };
      seen.add(move.to);
      queue.push({ stage: move.to, by });
    }
  return undefined;
}

const stageLabel = (kind: CKind | undefined, stage: string) =>
  labelOf(stage, kind?.d.stages?.[stage] as { words?: unknown } | undefined);
const alsoFills = (company: Company, kind: string, { fills }: Way) =>
  fills.length === 0
    ? ""
    : `, which fills in ${listed(fills.map((name) => fieldWord(company.c.def, kind, name)))}`;

const allMatchingRows = Effect.fn("SpaceAdjust.matchingRows")(function* (
  store: SpaceStore,
  orgId: string,
  who: Who,
  kind: string,
  field: string,
  value: string,
): Effect.fn.Return<ReadonlyArray<RawRow>, SqlError.SqlError> {
  const out: Array<RawRow> = [];
  let cursor: string | undefined;
  do {
    const page = yield* store.list(orgId, who, {
      kind,
      filters: [{ name: field, is: [value] }],
      size: 200,
      ...(cursor === undefined ? {} : { cursor }),
    });
    if (page === undefined || page.rows.length === 0) break;
    out.push(...page.rows);
    cursor = page.next;
  } while (cursor !== undefined);
  return out;
});

const countMatching = Effect.fn("SpaceAdjust.countMatching")(function* (
  store: SpaceStore,
  orgId: string,
  who: Who,
  kind: string,
  field: string,
  value: string,
): Effect.fn.Return<number, SqlError.SqlError> {
  const found = yield* store.list(orgId, who, {
    kind,
    filters: [{ name: field, is: [value] }],
    size: 1,
  });
  return found?.count ?? 0;
});

/** What has to change on live records before the new version can hold them. */
export const movingFor = Effect.fn("SpaceAdjust.movingFor")(function* (deps: {
  readonly store: SpaceStore;
  readonly orgId: string;
  readonly who: Who;
  readonly company: Company;
  readonly plan: AdjustPlan;
}): Effect.fn.Return<
  | { readonly ok: true; readonly moving: Moving; readonly records: number }
  | { readonly ok: false; readonly say: string },
  SqlError.SqlError
> {
  const { store, orgId, who, company, plan } = deps;
  const commands: Array<Moving["commands"][number]> = [];
  const touched = new Set<string>();

  for (const move of plan.stageMoves) {
    const kind = company.c.kinds[move.kind];
    if (kind === undefined) continue;
    const rows = yield* allMatchingRows(store, orgId, who, move.kind, "stage", move.from);
    if (rows.length === 0) continue;
    const way = wayBetween(kind, move.from, move.to);
    if (way === undefined)
      return {
        ok: false as const,
        say: `Records at “${stageLabel(kind, move.from)}” can't move by themselves to “${stageLabel(kind, move.to)}”. Pick another stage.`,
      };
    for (const row of rows) {
      for (const by of way.by) commands.push({ do: "move", id: row.id, by });
      touched.add(row.id);
    }
  }

  for (const move of plan.choiceMoves) {
    const kind = company.c.kinds[move.kind];
    if (kind === undefined) continue;
    const rows = yield* allMatchingRows(store, orgId, who, move.kind, move.field, move.from);
    if (rows.length > 0 && kind.d.posted)
      return {
        ok: false as const,
        say: `${rows.length} posted ${plural(rows.length, oneOf(company.c.def, move.kind), manyOf(company.c.def, move.kind))} use “${move.from}” and can't be changed.`,
      };
    for (const row of rows) {
      commands.push({ do: "edit", id: row.id, with: { [move.field]: move.to } });
      touched.add(row.id);
    }
  }

  return { ok: true as const, moving: { who, via: "adjust", commands }, records: touched.size };
});

/**
 * The live company once the planned records have moved and before anything else changes, so the
 * check can follow every other record from here into the new version.
 */
export function onceMoved(
  company: Company,
  space: string,
  plan: AdjustPlan,
): { readonly sources: ReadonlyArray<Source>; readonly problems: ReadonlyArray<ProblemLine> } {
  const source = company.sources.find((one) => one.space === space);
  if (source === undefined) return { sources: company.sources, problems: [] };
  const names = new Set([...plan.removedStages, ...plan.removedChoices].map((one) => one.kind));
  const kinds = [...names].flatMap((name): ReadonlyArray<AvalonEngineAdjustKindPatch> => {
    const kind = company.c.kinds[name];
    if (kind === undefined) return [];
    const gone = plan.removedStages.filter((one) => one.kind === name).map((one) => one.stage);
    const fields = Map.groupBy(
      plan.removedChoices.filter((one) => one.kind === name),
      (one) => one.field,
    );
    return [
      {
        kind: name,
        ...(gone.length === 0
          ? {}
          : {
              stages: kind.stages
                .filter((id) => !gone.includes(id))
                .map((id) => ({ id, label: stageLabel(kind, id) })),
              stageMoves: plan.stageMoves.filter((one) => one.kind === name),
            }),
        choices: [...fields].flatMap(([field, removed]) => {
          const ty = kind.fields[field]?.ty;
          if (ty?.t !== "choice") return [];
          return [
            { field, options: ty.of.filter((one) => !removed.some((was) => was.value === one)) },
          ];
        }),
        choiceMoves: plan.choiceMoves.filter((one) => one.kind === name),
      },
    ];
  });
  const { body, problems } = rewriteSpaceBody({
    sources: company.sources,
    companyC: company.c,
    space,
    body: source.body,
    patch: { kinds },
  });
  return {
    sources: company.sources.map((one) => (one.space === space ? { ...one, body } : one)),
    problems,
  };
}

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
    readonly impact: ReadonlyArray<AvalonEngineAdjustImpact>;
    readonly problems: ReadonlyArray<ProblemLine>;
    /** How many records it moves or changes. */
    readonly records: number;
  },
  SqlError.SqlError
> {
  const { store, orgId, who, company, space, rewrite } = deps;
  const impact: Array<AvalonEngineAdjustImpact> = [];
  const problems: Array<ProblemLine> = [...rewrite.problems];

  for (const removed of rewrite.removedStages) {
    const cKind = company.c.kinds[removed.kind];
    if (cKind === undefined) continue;
    const count = yield* countMatching(store, orgId, who, removed.kind, "stage", removed.stage);
    if (count === 0) continue;
    const fromLabel = stageLabel(cKind, removed.stage);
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
    const way = wayBetween(cKind, chosen.from, chosen.to);
    if (way === undefined) {
      const say = `${count} ${kindLabel} at “${fromLabel}” can't move by ${count === 1 ? "itself" : "themselves"} to “${toLabel}”. Pick another stage.`;
      impact.push({ kind: removed.kind, kindLabel, records: count, say, severity: "block" });
      problems.push(problem(`kinds.${removed.kind}.stages.${removed.stage}`, say));
      continue;
    }
    impact.push({
      kind: removed.kind,
      kindLabel,
      records: count,
      say: `${count} ${kindLabel} at “${fromLabel}” will move to “${toLabel}” when you publish${alsoFills(company, removed.kind, way)}.`,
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

  let records = 0;
  if (problems.length === 0 && rewrite.kind === "meaning") {
    const block = (kind: string, place: string, say: string) => {
      const known = company.c.def.kinds[kind] !== undefined;
      impact.push({
        kind: known ? kind : space,
        kindLabel: known ? manyOf(company.c.def, kind) : "records",
        records: 0,
        say,
        severity: "block",
      });
      problems.push(problem(place, say));
    };
    const plan = planOf(rewrite);
    const planned =
      plan === undefined ? undefined : yield* movingFor({ store, orgId, who, company, plan });
    if (planned?.ok === false) block("", `space.${space}`, planned.say);
    else {
      records = planned?.records ?? 0;
      const next = company.sources.map((one) =>
        one.space === space ? { ...one, version: one.version + 1, body: rewrite.body } : one,
      );
      for (const { place, say } of yield* store.misfits(orgId, next, planned?.moving))
        block(place.split(".")[1] ?? "", place, say);
    }
  }

  return { impact, problems, records };
});

/** Lines for the publish card showing how many live records will move when the owner taps Publish. */
export const migrationNeedsLook = Effect.fn("SpaceAdjust.needsLook")(function* (deps: {
  readonly store: SpaceStore;
  readonly orgId: string;
  readonly who: Who;
  readonly company: Company;
  readonly plan: AdjustPlan;
}): Effect.fn.Return<ReadonlyArray<NeedsLook>, SqlError.SqlError> {
  const { store, orgId, who, company, plan } = deps;
  const out: Array<NeedsLook> = [];
  for (const move of plan.stageMoves) {
    const cKind = company.c.kinds[move.kind];
    if (cKind === undefined) continue;
    const count = yield* countMatching(store, orgId, who, move.kind, "stage", move.from);
    if (count === 0) continue;
    const way = wayBetween(cKind, move.from, move.to);
    out.push({
      kind: move.kind,
      count,
      why: `moving from ${stageLabel(cKind, move.from)} to ${stageLabel(cKind, move.to)}${way === undefined ? "" : alsoFills(company, move.kind, way)}`,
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
