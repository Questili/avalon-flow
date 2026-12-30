import { AVALON_DEFAULT_HOME_CURRENCY } from "@t3tools/contracts/avalonCurrency";
import type {
  AvalonEngineAdjustBlock,
  AvalonEngineAdjustChoice,
  AvalonEngineAdjustField,
  AvalonEngineAdjustKind,
  AvalonEngineAdjustMove,
  AvalonEngineAdjustScreen,
  AvalonEngineAdjustStage,
  AvalonEngineAdjustView,
} from "@t3tools/contracts/avalonEngineAdjust";
import * as Effect from "effect/Effect";
import type * as SqlError from "effect/sql/SqlError";

import { everyName, isListed } from "../asleep.ts";
import { allReads, cx, empty, isDone, type Rec } from "../engine.ts";
import { walk, type C, type CKind, type Def, type Node } from "../lang.ts";
import { outlinesFor } from "../service/compose.ts";
import { iconPart } from "../service/icons.ts";
import { valueType } from "../service/shapes.ts";
import { kindWords, labelOf } from "../service/words.ts";
import type { Company, SpaceStore, Who } from "../types.ts";
import { numbersOfKind } from "./numbers.ts";

type Pinned = {
  readonly stages: Map<string, string>;
  readonly choices: Map<string, string>;
};

const pin = (map: Map<string, string>, key: string, reason: string) => {
  if (!map.has(key)) map.set(key, reason);
};

/** Walks every compiled formula across the whole company to find stages and choices named by rules or totals. */
export function pinnedInCompany(company: C, ownSpace: string): Pinned {
  const stages = new Map<string, string>();
  const choices = new Map<string, string>();

  const targetOf = (node: Node): { readonly kind: string; readonly field: string } | undefined => {
    if (node.op === "stage") return { kind: node.kind, field: "stage" };
    if (node.op === "field") return { kind: node.kind, field: node.name };
    if (node.op === "via") return targetOf(node.x);
    return undefined;
  };

  const inspectNode = (node: Node, reason: string) => {
    walk(node, (one) => {
      if (one.op === "in") {
        const target = targetOf(one.a);
        if (target === undefined) return;
        for (const value of one.of) {
          if (target.field !== "stage")
            pin(choices, `${target.kind}.${target.field}:${value}`, reason);
          // One that only counts as another isn't what a formula was written about, and can go.
          else if (company.kinds[target.kind]?.d.stages?.[value]?.like === undefined)
            pin(stages, `${target.kind}:${value}`, reason);
        }
        return;
      }
      if (one.op === "cmp" && (one.o === "=" || one.o === "!=")) {
        const [left, lit] = one.b.op === "lit" ? [one.a, one.b] : [one.b, one.a];
        if (lit.op !== "lit" || typeof lit.v !== "string") return;
        const target = targetOf(left);
        if (target === undefined) return;
        if (target.field === "stage") pin(stages, `${target.kind}:${lit.v}`, reason);
        else pin(choices, `${target.kind}.${target.field}:${lit.v}`, reason);
      }
    });
  };

  for (const kind of Object.values(company.kinds))
    for (const field of Object.values(kind.fields)) {
      if (field.ty.t !== "choice") continue;
      const { of } = field.ty;
      const yesNo = of.length === 2 && of.includes("yes") && of.includes("no");
      if (!field.d.auto && !yesNo) continue;
      for (const value of of)
        pin(
          choices,
          `${kind.name}.${field.name}:${value}`,
          field.d.auto ? "Filled in automatically" : "Yes/no option",
        );
    }

  // What sleeps is held to its rules too, and stops a step from going just the same.
  for (const kind of everyName(company.kinds).map((name) => company.kinds[name]!)) {
    const other = kind.space !== ownSpace;
    const prefix = other ? "used by another Space" : "used by rules or totals";
    for (const rule of kind.rules) inspectNode(rule.node, other ? prefix : "used by a rule");
    for (const list of Object.values(kind.only))
      for (const rule of list) inspectNode(rule.node, other ? prefix : "used by a rule");
    for (const { still } of kind.closings)
      for (const move of still) {
        const to = kind.d.moves?.[move]?.to;
        if (to) pin(stages, `${kind.name}:${to}`, prefix);
      }
    for (const val of Object.values(kind.values))
      inspectNode(val.node, other ? prefix : "used by a worked-out value");
    if (kind.done) inspectNode(kind.done, other ? prefix : "Says when records are finished");
    for (const wait of kind.waits) {
      if (wait.while) inspectNode(wait.while, other ? prefix : "used by reminders");
      if (wait.who) inspectNode(wait.who, other ? prefix : "used by reminders");
    }
    if (kind.unique?.where) inspectNode(kind.unique.where, other ? prefix : "used by a rule");
    if (kind.apart?.where) inspectNode(kind.apart.where, other ? prefix : "used by a rule");
    for (const sets of Object.values(kind.sets))
      for (const item of sets) inspectNode(item.node, other ? prefix : "Filled in by an action");
    for (const field of Object.values(kind.fields)) {
      for (const node of [field.start, field.suggest])
        if (node) inspectNode(node, other ? prefix : "Used as a starting value");
      for (const stage of field.d.need_at ?? [])
        pin(stages, `${kind.name}:${stage}`, "Requires fields at this stage");
      if (field.d.at) {
        const move = kind.d.moves?.[field.d.at];
        if (move?.to) pin(stages, `${kind.name}:${move.to}`, "Numbers records at this stage");
      }
    }
    for (const [stage, info] of Object.entries(kind.d.stages ?? {})) {
      if (info?.closes) pin(stages, `${kind.name}:${stage}`, "Closes other records at this stage");
      if (info?.locks) pin(stages, `${kind.name}:${stage}`, "Locks records at this stage");
    }
  }

  for (const figure of Object.values(company.figures)) inspectNode(figure.node, "used by a total");
  for (const grants of Object.values(company.roles))
    for (const grant of Object.values(grants).flat())
      if (grant.see) inspectNode(grant.see, "used by who can open records");
  for (const list of company.lists)
    if (list.where) inspectNode(list.where, "Used to filter a list");
  for (const { when } of company.automations)
    if (when.on === "moved") pin(stages, `${when.kind}:${when.to}`, "used by an automation");

  return { stages, choices };
}

/**
 * Whether every record at `stage` counts as finished. Where that also hangs on what a record holds,
 * only a step the rule names is an end.
 */
export function stageIsDone(c: C, kind: CKind, stage: string): boolean {
  if (!kind.done) return false;
  const reads = allReads(c, kind.done, kind.name);
  if (reads.some((read) => read.name !== "stage" || read.kind !== kind.name)) {
    let named = false;
    const look = (node: Node) =>
      walk(node, (one) => {
        if (one.op === "value" && one.kind === kind.name) look(kind.values[one.name]!.node);
        if (one.op === "in" && one.a.op === "stage") named ||= one.of.includes(stage);
        if (one.op !== "cmp" || one.o !== "=") return;
        const [left, right] = one.b.op === "lit" ? [one.a, one.b] : [one.b, one.a];
        named ||= left.op === "stage" && right.op === "lit" && right.v === stage;
      });
    look(kind.done);
    if (!named) return false;
  }
  const state = empty(c, "2026-01-01");
  const rec: Rec = {
    id: "check",
    kind: kind.name,
    rev: 1,
    stage,
    f: {},
    cur: AVALON_DEFAULT_HOME_CURRENCY,
    by: "owner",
    at: "2026-01-01T00:00",
    changed: "2026-01-01T00:00",
    since: "2026-01-01T00:00",
  };
  state.by[kind.name] = [rec];
  return isDone(cx(c, state), kind, rec);
}

type BlockDef = {
  readonly list?: string;
  readonly show?: ReadonlyArray<string>;
  readonly record?: ReadonlyArray<string>;
  readonly words?: unknown;
};

const availableColumns = (company: C, kindName: string) => {
  const kind = company.kinds[kindName];
  if (kind === undefined) return [];
  const names = [
    ...(kind.stages.length > 0 ? ["stage"] : []),
    ...Object.keys(kind.fields),
    ...Object.keys(kind.values),
  ];
  return names.map((name) => ({
    name,
    label:
      name === "stage"
        ? "Stage"
        : labelOf(
            name,
            (kind.d.fields[name] ?? kind.d.values?.[name]) as { words?: unknown } | undefined,
          ),
  }));
};

/** Builds the owner's hand-editable view of a live Space, with live record counts per step and choice. */
export const inspectSpace = Effect.fn("SpaceAdjust.inspect")(function* (deps: {
  readonly store: SpaceStore;
  readonly orgId: string;
  readonly who: Who;
  readonly company: Company;
  readonly space: string;
  readonly version: number;
  readonly def: Def;
  readonly draftWaits: boolean;
}): Effect.fn.Return<AvalonEngineAdjustView, SqlError.SqlError> {
  const { store, orgId, who, company, space, version, def, draftWaits } = deps;
  const pinned = pinnedInCompany(company.c, space);
  const kinds: Array<AvalonEngineAdjustKind> = [];

  for (const kindName of Object.keys(def.kinds)) {
    const cKind = company.c.kinds[kindName];
    if (cKind === undefined) continue;
    const kindDef = cKind.d;
    const words = kindWords(kindName, kindDef as { words?: unknown });

    const stageCounts = new Map<string, number>();
    let totalRecords = 0;
    const baseList = yield* store.list(orgId, who, {
      kind: kindName,
      size: 1,
      ...(cKind.stages.length > 0 ? { group: "stage" } : {}),
    });
    totalRecords = baseList?.count ?? 0;
    for (const group of baseList?.groups ?? []) {
      if (typeof group.value === "string") stageCounts.set(group.value, group.count);
    }

    const stages: Array<AvalonEngineAdjustStage> = cKind.stages.map((id) => {
      const info = kindDef.stages?.[id] as { locks?: boolean; words?: unknown } | undefined;
      const locks = info?.locks === true;
      const reason = pinned.stages.get(`${kindName}:${id}`);
      const needsFields = Object.values(cKind.fields).some((field) =>
        (field.d.need_at ?? []).includes(id),
      );
      return {
        id,
        label: labelOf(id, info),
        locks,
        records: stageCounts.get(id) ?? 0,
        pinned: reason !== undefined,
        ...(reason === undefined ? {} : { pinnedReason: reason }),
        done: stageIsDone(company.c, cKind, id),
        canReceive: !locks && !needsFields,
      };
    });

    const fields: Array<AvalonEngineAdjustField> = [];
    for (const [fieldName, fieldDef] of Object.entries(kindDef.fields)) {
      const cField = cKind.fields[fieldName];
      if (cField === undefined || cField.from !== undefined) continue;
      let choices: Array<AvalonEngineAdjustChoice> | undefined;
      if (cField.ty.t === "choice") {
        const counts = new Map<string, number>();
        if (totalRecords > 0) {
          const grouped = yield* store.list(orgId, who, {
            kind: kindName,
            group: fieldName,
            size: 1,
          });
          for (const group of grouped?.groups ?? []) {
            if (typeof group.value === "string") counts.set(group.value, group.count);
          }
        }
        choices = cField.ty.of.map((id) => {
          const reason = pinned.choices.get(`${kindName}.${fieldName}:${id}`);
          return {
            id,
            records: counts.get(id) ?? 0,
            pinned: reason !== undefined,
            ...(reason === undefined ? {} : { pinnedReason: reason }),
          };
        });
      }
      fields.push({
        name: fieldName,
        label: labelOf(fieldName, fieldDef as { words?: unknown }),
        type: valueType(cField.ty, cKind, fieldName),
        auto: fieldDef.auto === true,
        need: fieldDef.need === true,
        ...(choices === undefined ? {} : { choices }),
      });
    }

    const moves: Array<AvalonEngineAdjustMove> = Object.entries(kindDef.moves ?? {}).map(
      ([id, move]) => ({
        id,
        label: labelOf(id, move as { words?: unknown }),
      }),
    );

    kinds.push({
      kind: kindName,
      one: words.one,
      many: words.many,
      add: words.add,
      posted: kindDef.posted === true,
      records: totalRecords,
      stages,
      fields,
      moves,
      numbers: numbersOfKind(kindDef, cKind),
    });
  }

  const outline = outlinesFor(company).find((one) => one.space === space);
  const screens: Array<AvalonEngineAdjustScreen> = [];
  for (const [screenName, screenBody] of Object.entries(outline?.screens ?? {})) {
    const ofKind = typeof screenBody.of === "string" ? screenBody.of : undefined;
    const blocks: Array<AvalonEngineAdjustBlock> = [];
    for (const [blockId, raw] of Object.entries(screenBody)) {
      if (blockId === "of" || blockId === "words") continue;
      if (typeof raw !== "object" || raw === null || Array.isArray(raw)) continue;
      const block = raw as BlockDef;
      if (typeof block.list === "string" && isListed(company.c, block.list)) {
        blocks.push({
          id: blockId,
          label: labelOf(blockId, block),
          kind: block.list,
          mode: "list",
          shown: (block.show ?? []).filter((name) => isListed(company.c, block.list!, name)),
          available: availableColumns(company.c, block.list),
        });
      } else if (
        Array.isArray(block.record) &&
        ofKind !== undefined &&
        company.c.kinds[ofKind] !== undefined
      ) {
        blocks.push({
          id: blockId,
          label: labelOf(blockId, block),
          kind: ofKind,
          mode: "record",
          shown: block.record.filter((name) => isListed(company.c, ofKind, name)),
          available: availableColumns(company.c, ofKind),
        });
      }
    }
    if (blocks.length > 0) {
      screens.push({
        screen: screenName,
        label:
          screenName === "home" && screenBody.words === undefined
            ? def.name
            : labelOf(screenName, screenBody as { words?: unknown }),
        ...(ofKind === undefined ? {} : { of: ofKind }),
        blocks,
      });
    }
  }

  return {
    space,
    name: def.name,
    ...iconPart(def),
    version,
    draftWaits,
    kinds,
    screens,
  };
});
