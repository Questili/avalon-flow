import type {
  AvalonEngineAdjustChoiceMove,
  AvalonEngineAdjustPatch,
  AvalonEngineAdjustStageMove,
} from "@t3tools/contracts";
import { isMap, isSeq, Pair, parseDocument } from "yaml";

import { problem, readBody, type ProblemLine } from "../build/body.ts";
import { manyOf } from "../build/words.ts";
import { compileSources } from "../company.ts";
import { formulaOf, type C, type Def, type OnlyIf } from "../lang.ts";
import { iconOf } from "../service/icons.ts";
import { kindWords, labelOf } from "../service/words.ts";
import type { Source } from "../types.ts";
import { joinSteps } from "./addSteps.ts";
import { pinnedInCompany, stageIsDone } from "./inspect.ts";
import { numbersOfKind, replaceNumbers } from "./numbers.ts";
import {
  asMap,
  ensureMap,
  flowList,
  grantsAt,
  keyOf,
  movesIn,
  setLabel,
  stringList,
} from "./yamlParts.ts";

export type PlannedStageMove = AvalonEngineAdjustStageMove & { readonly kind: string };
export type PlannedChoiceMove = AvalonEngineAdjustChoiceMove & { readonly kind: string };

export type RewriteResult = {
  readonly body: string;
  readonly kind: "none" | "looks" | "meaning";
  readonly summary: ReadonlyArray<string>;
  readonly problems: ReadonlyArray<ProblemLine>;
  readonly stageMoves: ReadonlyArray<PlannedStageMove>;
  readonly choiceMoves: ReadonlyArray<PlannedChoiceMove>;
  readonly removedStages: ReadonlyArray<{ readonly kind: string; readonly stage: string }>;
  readonly removedChoices: ReadonlyArray<{
    readonly kind: string;
    readonly field: string;
    readonly value: string;
  }>;
  readonly def?: Def;
  readonly c?: C;
};

const slugOf = (label: string, taken: ReadonlySet<string>): string => {
  const base =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .replace(/^(\d)/, "s_$1")
      .slice(0, 48) || "step";
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1) {
    const next = `${base}_${n}`;
    if (!taken.has(next)) return next;
  }
};

/**
 * Strips labels, display-only screen columns, and display-only option order to prove whether a
 * change alters any meaning, rule, formula, access, or initial stage.
 */
const semanticFingerprint = (def: Def): string => {
  const kinds = Object.fromEntries(
    Object.entries(def.kinds)
      .toSorted(([a], [b]) => a.localeCompare(b))
      .map(([kindName, kind]) => {
        const stages = Object.keys(kind.stages ?? {});
        const stageLocks = Object.fromEntries(
          stages.toSorted().map((id) => [id, kind.stages?.[id]?.locks === true]),
        );
        const fields = Object.fromEntries(
          Object.entries(kind.fields)
            .toSorted(([a], [b]) => a.localeCompare(b))
            .map(([fName, field]) => {
              const { words: _w, ...rest } = field;
              return [
                fName,
                {
                  ...rest,
                  ...(rest.of === undefined ? {} : { of: [...rest.of].toSorted() }),
                },
              ];
            }),
        );
        const moves = Object.fromEntries(
          Object.entries(kind.moves ?? {})
            .toSorted(([a], [b]) => a.localeCompare(b))
            .map(([mName, move]) => {
              const { words: _w, ...rest } = move;
              return [mName, { ...rest, from: [...rest.from].toSorted() }];
            }),
        );
        const { words: _kw, asks: _asks, stages: _st, fields: _f, moves: _m, ...kindRest } = kind;
        return [
          kindName,
          {
            ...kindRest,
            firstStage: stages[0] ?? null,
            stageLocks,
            fields,
            moves,
          },
        ];
      }),
  );
  const screens = Object.fromEntries(
    Object.entries(def.screens ?? {})
      .toSorted(([a], [b]) => a.localeCompare(b))
      .map(([scrName, screen]) => {
        const blocks = Object.fromEntries(
          Object.entries(screen ?? {})
            .filter(([key]) => key !== "words")
            .toSorted(([a], [b]) => a.localeCompare(b))
            .map(([bName, block]) => {
              if (typeof block !== "object" || block === null || Array.isArray(block))
                return [bName, block];
              const {
                words: _bw,
                show: _show,
                record: _record,
                ...rest
              } = block as Record<string, unknown>;
              return [bName, rest];
            }),
        );
        return [scrName, blocks];
      }),
  );
  return JSON.stringify(
    {
      space: def.space,
      uses: def.uses ?? null,
      kinds,
      figures: def.figures ?? null,
      roles: def.roles ?? null,
      screens,
    },
    (_key, value: unknown) =>
      typeof value === "object" && value !== null && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).toSorted(([a], [b]) => a.localeCompare(b)))
        : value,
  );
};

/** True only when nothing in meaning, rules, roles, initial stage, or choice sets changed. */
export function isLooksOnly(before: Def, after: Def): boolean {
  return semanticFingerprint(before) === semanticFingerprint(after);
}

/** Applies a structured owner adjustment patch to a live Space's YAML body, preserving comments. */
export function rewriteSpaceBody(input: {
  readonly sources: ReadonlyArray<Source>;
  readonly companyC: C;
  readonly space: string;
  readonly body: string;
  readonly patch: AvalonEngineAdjustPatch;
}): RewriteResult {
  const { sources, companyC, space, body, patch } = input;
  const beforeRead = readBody(space, body);
  if (beforeRead.def === undefined) {
    return {
      body,
      kind: "none",
      summary: [],
      problems: beforeRead.problems,
      stageMoves: [],
      choiceMoves: [],
      removedStages: [],
      removedChoices: [],
    };
  }
  const beforeDef = beforeRead.def;
  const doc = parseDocument(body, { prettyErrors: true });
  if (doc.errors.length > 0) {
    return {
      body,
      kind: "none",
      summary: [],
      problems: [problem("the text", "This Space's definition couldn't be read.")],
      stageMoves: [],
      choiceMoves: [],
      removedStages: [],
      removedChoices: [],
    };
  }

  const pinned = pinnedInCompany(companyC, space);
  const summary: Array<string> = [];
  const problems: Array<ProblemLine> = [];
  const stageMoves: Array<PlannedStageMove> = [];
  const choiceMoves: Array<PlannedChoiceMove> = [];
  const removedStages: Array<{ readonly kind: string; readonly stage: string }> = [];
  const removedChoices: Array<{
    readonly kind: string;
    readonly field: string;
    readonly value: string;
  }> = [];

  if (patch.name !== undefined && patch.name !== beforeDef.name) {
    doc.setIn(["name"], patch.name);
    summary.push(`Renames the Space to “${patch.name}”.`);
  }

  if (patch.icon !== undefined && patch.icon !== iconOf(beforeDef)) {
    doc.setIn(["icon"], patch.icon);
    summary.push("Changes the Space's icon.");
  }

  for (const kindPatch of patch.kinds ?? []) {
    const kindName = kindPatch.kind;
    const kindDef = beforeDef.kinds[kindName];
    const cKind = companyC.kinds[kindName];
    if (kindDef === undefined || cKind === undefined) {
      problems.push(problem(`kinds.${kindName}`, `There is no kind “${kindName}” in this Space.`));
      continue;
    }
    const many = manyOf(beforeDef, kindName);

    // 1. Kind words
    for (const [slot, value] of [
      ["one", kindPatch.one],
      ["many", kindPatch.many],
      ["add", kindPatch.add],
    ] as const) {
      if (value === undefined) continue;
      if (kindWords(kindName, kindDef)[slot] !== value) {
        setLabel(ensureMap(doc, ["kinds", kindName, "words"]), slot, value);
        summary.push(`Changes wording on ${many} to “${value}”.`);
      }
    }

    // 2. Field labels
    for (const [fieldName, nextLabel] of Object.entries(kindPatch.fieldLabels ?? {})) {
      const fieldDef = kindDef.fields[fieldName];
      if (fieldDef === undefined) continue;
      const beforeLabel = labelOf(fieldName, fieldDef as { words?: unknown });
      if (beforeLabel !== nextLabel) {
        setLabel(ensureMap(doc, ["kinds", kindName, "fields", fieldName]), "words", nextLabel);
        summary.push(`Renames “${beforeLabel}” to “${nextLabel}”.`);
      }
    }

    // 3. Move labels
    for (const [moveName, nextLabel] of Object.entries(kindPatch.moveLabels ?? {})) {
      const moveDef = kindDef.moves?.[moveName];
      if (moveDef === undefined) continue;
      const beforeLabel = labelOf(moveName, moveDef as { words?: unknown });
      if (beforeLabel !== nextLabel) {
        setLabel(ensureMap(doc, ["kinds", kindName, "moves", moveName]), "words", nextLabel);
        summary.push(`Renames action “${beforeLabel}” to “${nextLabel}”.`);
      }
    }

    // 4. Stages (add, rename, reorder, remove)
    if (kindPatch.stages !== undefined && cKind.stages.length > 0) {
      const beforeStages = cKind.stages;
      const stageMap = asMap(doc, ["kinds", kindName, "stages"]);
      if (stageMap !== undefined) {
        const takenIds = new Set(beforeStages);
        const keptIds = new Set<string>();
        const desired: Array<{
          readonly id: string;
          readonly label: string;
          readonly added: boolean;
        }> = [];
        const seenLabels = new Set<string>();

        for (const item of kindPatch.stages) {
          const norm = item.label.trim().toLowerCase();
          if (seenLabels.has(norm)) {
            problems.push(
              problem(`kinds.${kindName}.stages`, `Two steps can't both be named “${item.label}”.`),
            );
            continue;
          }
          seenLabels.add(norm);
          if (item.id !== undefined && beforeStages.includes(item.id)) {
            keptIds.add(item.id);
            desired.push({ id: item.id, label: item.label, added: false });
          } else {
            const id = slugOf(item.label, takenIds);
            takenIds.add(id);
            keptIds.add(id);
            desired.push({ id, label: item.label, added: true });
          }
        }

        const removed = beforeStages.filter((id) => !keptIds.has(id));
        for (const id of removed) {
          const pinReason = pinned.stages.get(`${kindName}:${id}`);
          if (pinReason !== undefined) {
            const label = labelOf(id, kindDef.stages?.[id] as { words?: unknown });
            problems.push(
              problem(
                `kinds.${kindName}.stages.${id}`,
                `Can't remove “${label}”: ${pinReason.toLowerCase()}.`,
              ),
            );
          }
        }

        const openBefore = beforeStages.filter(
          (id) => !stageIsDone(companyC, cKind, id) && kindDef.stages?.[id]?.locks !== true,
        );
        const fallbackTarget =
          desired.find((one) => !one.added && openBefore.includes(one.id))?.id ??
          desired.find((one) => !one.added)?.id;

        const moveTargets = new Map<string, string>();
        for (const move of kindPatch.stageMoves ?? []) {
          if (removed.includes(move.from) && keptIds.has(move.to)) {
            moveTargets.set(move.from, move.to);
            stageMoves.push({ kind: kindName, from: move.from, to: move.to });
          }
        }
        for (const id of removed) removedStages.push({ kind: kindName, stage: id });

        if (problems.length === 0) {
          // Rebuild stages YAMLMap in the exact desired order.
          const oldPairs = new Map(stageMap.items.map((pair) => [keyOf(pair), pair]));
          const nextPairs: Array<Pair> = [];
          const addedEntries: Array<{ readonly id: string; readonly label: string }> = [];

          for (const entry of desired) {
            const old = oldPairs.get(entry.id);
            if (old !== undefined) {
              const oldLabel = labelOf(entry.id, kindDef.stages?.[entry.id] as { words?: unknown });
              if (oldLabel !== entry.label) {
                if (isMap(old.value)) setLabel(old.value, "words", entry.label);
                else old.value = doc.createNode({ words: entry.label }, { flow: true });
                summary.push(`Renames step “${oldLabel}” to “${entry.label}”.`);
                const autoMove = kindDef.moves?.[`to_${entry.id}`];
                if (
                  autoMove !== undefined &&
                  labelOf(`to_${entry.id}`, autoMove as { words?: unknown }) ===
                    `Move to ${oldLabel}`
                ) {
                  setLabel(
                    ensureMap(doc, ["kinds", kindName, "moves", `to_${entry.id}`]),
                    "words",
                    `Move to ${entry.label}`,
                  );
                }
              }
              nextPairs.push(old);
            } else {
              addedEntries.push({ id: entry.id, label: entry.label });
              nextPairs.push(
                new Pair(
                  doc.createNode(entry.id),
                  doc.createNode({ words: entry.label }, { flow: true }),
                ),
              );
            }
          }
          stageMap.items = nextPairs;

          const desiredOrder = desired.map((one) => one.id);
          if (
            removed.length === 0 &&
            addedEntries.length === 0 &&
            desiredOrder.join(",") !== beforeStages.join(",")
          ) {
            summary.push(
              desiredOrder[0] !== beforeStages[0]
                ? `Reorders steps and starts new records at “${desired[0]!.label}”.`
                : `Reorders steps on ${many}.`,
            );
          }

          const movesMap = ensureMap(doc, ["kinds", kindName, "moves"]);
          const removedMoveIds = new Set<string>();
          const redirectMoveBy = new Map<string, string>();
          const findMoveTo = (targetStage: string): string | undefined =>
            movesIn(movesMap).find(
              (move) => !removedMoveIds.has(move.id) && move.to === targetStage,
            )?.id;

          // Handle removed stages in moves, roles, and screens.
          if (removed.length > 0) {
            for (const id of removed) {
              const label = labelOf(id, kindDef.stages?.[id] as { words?: unknown });
              const target = moveTargets.get(id);
              const targetLabel =
                target === undefined
                  ? undefined
                  : (desired.find((one) => one.id === target)?.label ?? target);
              summary.push(
                targetLabel === undefined
                  ? `Removes step “${label}”.`
                  : `Removes step “${label}” and moves its records to “${targetLabel}”.`,
              );
            }
            const nextMoveItems: Array<Pair> = [];
            for (const pair of movesMap.items) {
              const moveId = keyOf(pair);
              if (!isMap(pair.value)) {
                nextMoveItems.push(pair);
                continue;
              }
              const to = String(pair.value.get("to") ?? "");
              const from = stringList(pair.value.get("from", true));
              const keptFrom = from.filter((stage) => keptIds.has(stage));
              if (removed.includes(to)) {
                const fromDone = keptFrom.some((stage) => stageIsDone(companyC, cKind, stage));
                const target = moveTargets.get(to) ?? fallbackTarget;
                if (fromDone && target !== undefined && keptFrom.length > 0) {
                  pair.value.set("to", target);
                  pair.value.set("from", flowList(doc, keptFrom));
                  nextMoveItems.push(pair);
                } else {
                  removedMoveIds.add(moveId);
                  if (target !== undefined) redirectMoveBy.set(moveId, target);
                }
                continue;
              }
              if (keptFrom.length === 0) {
                removedMoveIds.add(moveId);
                continue;
              }
              if (keptFrom.length !== from.length) {
                pair.value.set("from", flowList(doc, keptFrom));
              }
              nextMoveItems.push(pair);
            }
            movesMap.items = nextMoveItems;

            if (removedMoveIds.size > 0) {
              // Clean removed moves out of roles.*.do and screens.*.buttons
              const rolesMap = asMap(doc, ["roles"]);
              for (const rolePair of rolesMap?.items ?? []) {
                if (!isMap(rolePair.value)) continue;
                for (const grant of grantsAt(rolePair.value, kindName)) {
                  const doSeq = grant.get("do", true);
                  if (!isSeq(doSeq)) continue;
                  const keptDo = stringList(doSeq).filter((act) => !removedMoveIds.has(act));
                  grant.set("do", flowList(doc, keptDo));
                }
              }
              const screensMap = asMap(doc, ["screens"]);
              for (const scrPair of screensMap?.items ?? []) {
                if (!isMap(scrPair.value)) continue;
                for (const blkPair of scrPair.value.items) {
                  if (!isMap(blkPair.value)) continue;
                  const btns = blkPair.value.get("buttons", true);
                  if (!isSeq(btns)) continue;
                  const keptBtns = stringList(btns).filter((btn) => !removedMoveIds.has(btn));
                  blkPair.value.set("buttons", flowList(doc, keptBtns));
                }
              }
            }
            // Stories follow: a removed move is redirected or left out, and a removed step isn't named.
            const examplesSeq = doc.getIn(["examples"], true);
            if (isSeq(examplesSeq)) {
              const moveInfo = new Map(movesIn(movesMap).map((move) => [move.id, move]));
              const initialStage = desired[0]?.id;
              for (const ex of examplesSeq.items) {
                if (!isMap(ex)) continue;
                const stepsSeq = ex.get("steps", true);
                if (!isSeq(stepsSeq)) continue;
                const aliasStage = new Map<string, string>();
                const stageBefore = new Map<string, string>();
                const goes = (alias: string, to: string) => {
                  const was = aliasStage.get(alias);
                  const now = to === "previous" ? (stageBefore.get(alias) ?? initialStage) : to;
                  if (was !== undefined && was !== now) stageBefore.set(alias, was);
                  if (now !== undefined) aliasStage.set(alias, now);
                };
                const rewritten: Array<unknown> = [];
                // A story may count its moves, so the next one is told where this one fell out.
                const nextMoveNow = (at: number, alias: string) => {
                  const after = stepsSeq.items.slice(at + 1);
                  const next = after.find((one) => !(isMap(one) && one.has("expect")));
                  if (!isMap(next) || String(next.get("move") ?? "") !== alias) return;
                  const info = moveInfo.get(String(next.get("by") ?? ""));
                  const namesStep = after
                    .slice(0, after.indexOf(next))
                    .some((one) => isMap(one) && one.hasIn(["expect", `${alias}.stage`]));
                  if (
                    info === undefined ||
                    namesStep ||
                    !info.from.includes(aliasStage.get(alias) ?? "") ||
                    stageIsDone(companyC, cKind, info.to)
                  ) {
                    return;
                  }
                  rewritten.push(next.clone());
                  goes(alias, info.to);
                };
                for (const [at, step] of stepsSeq.items.entries()) {
                  const expected = isMap(step) ? step.get("expect", true) : undefined;
                  if (isMap(expected))
                    for (const [alias, stage] of aliasStage)
                      if (removed.includes(String(expected.get(`${alias}.stage`) ?? "")))
                        expected.set(`${alias}.stage`, stage);
                  if (isMap(step) && String(step.get("add") ?? "") === kindName) {
                    const alias = String(step.get("as") ?? "");
                    if (alias && initialStage) aliasStage.set(alias, initialStage);
                    rewritten.push(step);
                    continue;
                  }
                  if (isMap(step) && step.has("move")) {
                    const alias = String(step.get("move") ?? "");
                    const by = String(step.get("by") ?? "");
                    const cur = aliasStage.get(alias);
                    if (removedMoveIds.has(by)) {
                      const targetStage = redirectMoveBy.get(by);
                      if (targetStage && cur !== targetStage) {
                        const replacement = findMoveTo(targetStage);
                        const info = replacement ? moveInfo.get(replacement) : undefined;
                        if (replacement && info && (cur === undefined || info.from.includes(cur))) {
                          step.set("by", replacement);
                          goes(alias, targetStage);
                          rewritten.push(step);
                        }
                      } else {
                        nextMoveNow(at, alias);
                      }
                      continue;
                    }
                    const info = moveInfo.get(by);
                    if (info !== undefined) {
                      if (cur !== undefined && cur === info.to && !info.from.includes(cur)) {
                        nextMoveNow(at, alias);
                        continue;
                      }
                      goes(alias, info.to);
                    }
                  }
                  rewritten.push(step);
                }
                stepsSeq.items = rewritten;
              }
            }
          }

          if (addedEntries.length > 0) {
            const joined = joinSteps({
              doc,
              kind: kindName,
              many,
              moves: movesMap,
              steps: desired,
              added: addedEntries,
              open: openBefore.filter((id) => keptIds.has(id)),
              asking: new Set(
                Object.values(cKind.fields).flatMap((field) => field.d.need_at ?? []),
              ),
            });
            summary.push(...joined.summary);
            problems.push(...joined.problems);
          }
        }
      }
    }

    // 5. Choices (add, reorder, remove)
    for (const choiceEdit of kindPatch.choices ?? []) {
      const fieldName = choiceEdit.field;
      const fieldDef = kindDef.fields[fieldName];
      const cField = cKind.fields[fieldName];
      if (fieldDef === undefined || cField?.ty.t !== "choice") {
        problems.push(
          problem(`kinds.${kindName}.fields.${fieldName}`, `“${fieldName}” is not a choice field.`),
        );
        continue;
      }
      const beforeOptions = cField.ty.of;
      const deduped: Array<string> = [];
      const seen = new Set<string>();
      for (const option of choiceEdit.options) {
        const trimmed = option.trim();
        if (!trimmed) continue;
        if (seen.has(trimmed)) {
          problems.push(
            problem(
              `kinds.${kindName}.fields.${fieldName}`,
              `Duplicate choice “${trimmed}” on ${labelOf(fieldName, fieldDef as { words?: unknown })}.`,
            ),
          );
          continue;
        }
        seen.add(trimmed);
        deduped.push(trimmed);
      }
      if (deduped.length === 0) {
        problems.push(
          problem(`kinds.${kindName}.fields.${fieldName}`, "A choice needs at least one option."),
        );
        continue;
      }
      const removed = beforeOptions.filter((opt) => !seen.has(opt));
      const added = deduped.filter((opt) => !beforeOptions.includes(opt));
      for (const opt of removed) {
        const pinReason = pinned.choices.get(`${kindName}.${fieldName}:${opt}`);
        if (pinReason !== undefined) {
          problems.push(
            problem(
              `kinds.${kindName}.fields.${fieldName}`,
              `Can't remove choice “${opt}”: ${pinReason.toLowerCase()}.`,
            ),
          );
        }
        removedChoices.push({ kind: kindName, field: fieldName, value: opt });
      }
      for (const move of kindPatch.choiceMoves ?? []) {
        if (move.field !== fieldName) continue;
        if (removed.includes(move.from) && (move.to === null || seen.has(move.to))) {
          choiceMoves.push({ kind: kindName, field: fieldName, from: move.from, to: move.to });
        }
      }
      if (deduped.join("\0") !== beforeOptions.join("\0")) {
        doc.setIn(["kinds", kindName, "fields", fieldName, "of"], flowList(doc, deduped));
        const fieldLabel = labelOf(fieldName, fieldDef as { words?: unknown });
        if (added.length > 0)
          summary.push(`Adds ${added.map((one) => `“${one}”`).join(", ")} to ${fieldLabel}.`);
        if (removed.length > 0) {
          summary.push(
            `Removes ${removed.map((one) => `“${one}”`).join(", ")} from ${fieldLabel}.`,
          );
          const choiceMap = new Map<string, string | null>();
          for (const opt of removed) {
            const explicit = choiceMoves.find(
              (one) => one.kind === kindName && one.field === fieldName && one.from === opt,
            );
            choiceMap.set(opt, explicit !== undefined ? explicit.to : deduped[0]!);
          }
          const examplesSeq = doc.getIn(["examples"], true);
          if (isSeq(examplesSeq)) {
            for (const ex of examplesSeq.items) {
              if (!isMap(ex)) continue;
              const stepsSeq = ex.get("steps", true);
              if (!isSeq(stepsSeq)) continue;
              const aliases = new Set<string>();
              for (const step of stepsSeq.items) {
                if (!isMap(step)) continue;
                const isAdd = String(step.get("add") ?? "") === kindName;
                if (isAdd && step.has("as")) aliases.add(String(step.get("as") ?? ""));
                const isEdit = step.has("edit") && aliases.has(String(step.get("edit") ?? ""));
                if (isAdd || isEdit) {
                  const withMap = step.get("with", true);
                  if (isMap(withMap) && withMap.has(fieldName)) {
                    const cur = String(withMap.get(fieldName) ?? "");
                    if (choiceMap.has(cur)) {
                      const nextVal = choiceMap.get(cur);
                      if (nextVal === null) withMap.delete(fieldName);
                      else withMap.set(fieldName, nextVal);
                    }
                  }
                }
                const expectMap = step.get("expect", true);
                if (isMap(expectMap)) {
                  for (const alias of aliases) {
                    const key = `${alias}.${fieldName}`;
                    if (!expectMap.has(key)) continue;
                    const cur = String(expectMap.get(key) ?? "");
                    if (choiceMap.has(cur)) {
                      const nextVal = choiceMap.get(cur);
                      expectMap.set(key, nextVal);
                    }
                  }
                }
              }
            }
          }
        }
        if (added.length === 0 && removed.length === 0)
          summary.push(`Reorders choices for ${fieldLabel}.`);
      }
    }

    // 6. Numbers in rules, only_if, and threshold values
    if (kindPatch.numbers && kindPatch.numbers.length > 0) {
      const existing = new Map(numbersOfKind(kindDef, cKind).map((n) => [n.id, n]));
      const byTarget = new Map<
        string,
        {
          readonly where: "rule" | "only_if" | "value";
          readonly name: string;
          readonly edits: Map<number, number>;
          say?: string;
        }
      >();
      for (const edit of kindPatch.numbers) {
        const current = existing.get(edit.id);
        if (current === undefined) continue;
        if (!Number.isFinite(edit.value)) {
          problems.push(
            problem(`kinds.${kindName}`, `Enter a valid number for “${current.label}”.`),
          );
          continue;
        }
        const parts = edit.id.split(":");
        const tokenIndex = Number(parts.at(-1));
        const key = `${current.where}:${current.name}`;
        let bucket = byTarget.get(key);
        if (bucket === undefined) {
          bucket = { where: current.where, name: current.name, edits: new Map() };
          byTarget.set(key, bucket);
        }
        if (edit.value !== current.value) {
          bucket.edits.set(tokenIndex, edit.value);
          summary.push(
            `Changes “${current.label}” from ${current.value} to ${edit.value}${current.unit ? ` ${current.unit}` : ""}.`,
          );
        }
        if (edit.say !== undefined && edit.say !== current.say) {
          bucket.say = edit.say;
          if (edit.value === current.value) summary.push(`Updates rule wording to “${edit.say}”.`);
        }
      }

      for (const bucket of byTarget.values()) {
        if (bucket.where === "rule") {
          const rule = kindDef.rules?.[bucket.name];
          if (rule === undefined) continue;
          const next = replaceNumbers(rule.is, bucket.edits);
          if (next.changed)
            doc.setIn(["kinds", kindName, "rules", bucket.name, "is"], next.formula);
          if (bucket.say !== undefined)
            doc.setIn(["kinds", kindName, "rules", bucket.name, "say"], bucket.say);
        } else if (bucket.where === "only_if") {
          const onlyIf = kindDef.only_if;
          if (onlyIf === undefined) continue;
          const single = typeof onlyIf.is === "string";
          const rule: OnlyIf | undefined = single
            ? (onlyIf as OnlyIf)
            : (onlyIf as Record<string, OnlyIf>)[bucket.name];
          if (rule === undefined) continue;
          const path = single
            ? ["kinds", kindName, "only_if"]
            : ["kinds", kindName, "only_if", bucket.name];
          const next = replaceNumbers(rule.is, bucket.edits);
          if (next.changed) doc.setIn([...path, "is"], next.formula);
          if (bucket.say !== undefined) doc.setIn([...path, "say"], bucket.say);
        } else {
          const worked = kindDef.values?.[bucket.name];
          if (worked === undefined) continue;
          const next = replaceNumbers(formulaOf(worked), bucket.edits);
          const at = ["kinds", kindName, "values", bucket.name];
          if (next.changed)
            doc.setIn(typeof worked === "object" ? [...at, "is"] : at, next.formula);
        }
      }
    }
  }

  // 7. Screen blocks (labels, fields shown and their order)
  for (const blockPatch of patch.blocks ?? []) {
    const screenNode = asMap(doc, ["screens", blockPatch.screen]);
    const blockNode = screenNode?.get(blockPatch.block, true);
    if (!isMap(blockNode)) {
      problems.push(
        problem(
          `screens.${blockPatch.screen}.${blockPatch.block}`,
          "That screen block isn't in this Space.",
        ),
      );
      continue;
    }
    if (blockPatch.label !== undefined) {
      const beforeLabel = labelOf(blockPatch.block, { words: blockNode.get("words") });
      if (beforeLabel !== blockPatch.label) {
        setLabel(blockNode, "words", blockPatch.label);
        summary.push(`Renames section “${beforeLabel}” to “${blockPatch.label}”.`);
      }
    }
    if (blockPatch.shown !== undefined) {
      const key = blockNode.has("list") ? "show" : blockNode.has("record") ? "record" : null;
      if (key === null) continue;
      const beforeShown = stringList(blockNode.get(key, true));
      const deduped = [...new Set(blockPatch.shown)];
      if (deduped.length === 0) {
        problems.push(
          problem(
            `screens.${blockPatch.screen}.${blockPatch.block}`,
            "Keep at least one field shown.",
          ),
        );
        continue;
      }
      if (deduped.join(",") !== beforeShown.join(",")) {
        blockNode.set(key, flowList(doc, deduped));
        const blockLabel = labelOf(blockPatch.block, { words: blockNode.get("words") });
        summary.push(`Updates fields shown in “${blockLabel}”.`);
      }
    }
  }

  const nextBody = doc.toString({ lineWidth: 0 });
  if (problems.length > 0) {
    return {
      body: nextBody,
      kind: "meaning",
      summary,
      problems,
      stageMoves,
      choiceMoves,
      removedStages,
      removedChoices,
    };
  }

  if (summary.length === 0 && nextBody === body) {
    return {
      body,
      kind: "none",
      summary: [],
      problems: [],
      stageMoves,
      choiceMoves,
      removedStages,
      removedChoices,
    };
  }

  const afterRead = readBody(space, nextBody);
  if (afterRead.def === undefined) {
    return {
      body: nextBody,
      kind: "meaning",
      summary,
      problems: afterRead.problems,
      stageMoves,
      choiceMoves,
      removedStages,
      removedChoices,
    };
  }

  const nextSources = sources.map((one) =>
    one.space === space ? { ...one, version: one.version + 1, body: nextBody } : one,
  );
  const compiled = compileSources(nextSources);
  if (compiled.problems.length > 0) {
    return {
      body: nextBody,
      kind: "meaning",
      summary,
      problems: compiled.problems.map((p) => problem(p.place || "the text", p.message, p.fits)),
      stageMoves,
      choiceMoves,
      removedStages,
      removedChoices,
    };
  }

  const looksOnly =
    stageMoves.length === 0 &&
    choiceMoves.length === 0 &&
    removedStages.length === 0 &&
    removedChoices.length === 0 &&
    isLooksOnly(beforeDef, afterRead.def);

  return {
    body: nextBody,
    kind: looksOnly ? "looks" : "meaning",
    summary,
    problems: [],
    stageMoves,
    choiceMoves,
    removedStages,
    removedChoices,
    def: afterRead.def,
    c: compiled.c,
  };
}
