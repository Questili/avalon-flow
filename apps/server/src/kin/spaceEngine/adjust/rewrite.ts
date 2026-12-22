import type {
  KinEngineAdjustChoiceMove,
  KinEngineAdjustPatch,
  KinEngineAdjustStageMove,
} from "@t3tools/contracts";
import { isMap, isSeq, Pair, parseDocument, type Document, type YAMLMap } from "yaml";

import { problem, readBody, type ProblemLine } from "../build/body.ts";
import { compileSources } from "../company.ts";
import type { C, Def, OnlyIf } from "../lang.ts";
import { labelOf } from "../service/words.ts";
import type { Source } from "../types.ts";
import { pinnedInCompany, stageIsDone } from "./inspect.ts";
import { numbersOfKind, replaceNumbers } from "./numbers.ts";

export type PlannedStageMove = KinEngineAdjustStageMove & { readonly kind: string };
export type PlannedChoiceMove = KinEngineAdjustChoiceMove & { readonly kind: string };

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

const asMap = (doc: Document, path: ReadonlyArray<string>): YAMLMap | undefined => {
  const found = doc.getIn(path, true);
  return isMap(found) ? found : undefined;
};

const ensureMap = (doc: Document, path: ReadonlyArray<string>): YAMLMap => {
  const existing = doc.getIn(path, true);
  if (isMap(existing)) return existing;
  const created = doc.createNode({});
  doc.setIn(path, created);
  return doc.getIn(path, true) as YAMLMap;
};

const stringList = (node: unknown): Array<string> =>
  isSeq(node) ? node.items.map((item) => String((item as { value?: unknown })?.value ?? item)) : [];

const setFlowList = (doc: Document, path: ReadonlyArray<string>, items: ReadonlyArray<string>) => {
  doc.setIn(path, doc.createNode([...items], { flow: true }));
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
  readonly patch: KinEngineAdjustPatch;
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

  for (const kindPatch of patch.kinds ?? []) {
    const kindName = kindPatch.kind;
    const kindDef = beforeDef.kinds[kindName];
    const cKind = companyC.kinds[kindName];
    if (kindDef === undefined || cKind === undefined) {
      problems.push(problem(`kinds.${kindName}`, `There is no kind “${kindName}” in this Space.`));
      continue;
    }

    // 1. Kind words
    for (const [slot, value] of [
      ["one", kindPatch.one],
      ["many", kindPatch.many],
      ["add", kindPatch.add],
    ] as const) {
      if (value === undefined) continue;
      const beforeWord = (kindDef.words as Record<string, unknown> | undefined)?.[slot];
      if (beforeWord !== value) {
        ensureMap(doc, ["kinds", kindName, "words"]);
        doc.setIn(["kinds", kindName, "words", slot], value);
        summary.push(`Changes wording on ${kindDef.words?.many ?? kindName} to “${value}”.`);
      }
    }

    // 2. Field labels
    for (const [fieldName, nextLabel] of Object.entries(kindPatch.fieldLabels ?? {})) {
      const fieldDef = kindDef.fields[fieldName];
      if (fieldDef === undefined) continue;
      const beforeLabel = labelOf(fieldName, fieldDef as { words?: unknown });
      if (beforeLabel !== nextLabel) {
        doc.setIn(["kinds", kindName, "fields", fieldName, "words"], nextLabel);
        summary.push(`Renames “${beforeLabel}” to “${nextLabel}”.`);
      }
    }

    // 3. Move labels
    for (const [moveName, nextLabel] of Object.entries(kindPatch.moveLabels ?? {})) {
      const moveDef = kindDef.moves?.[moveName];
      if (moveDef === undefined) continue;
      const beforeLabel = labelOf(moveName, moveDef as { words?: unknown });
      if (beforeLabel !== nextLabel) {
        doc.setIn(["kinds", kindName, "moves", moveName, "words"], nextLabel);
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
          const oldPairs = new Map(
            stageMap.items.map((pair) => [
              String((pair.key as { value?: unknown })?.value ?? pair.key),
              pair,
            ]),
          );
          const nextPairs: Array<Pair> = [];
          const addedEntries: Array<{ readonly id: string; readonly label: string }> = [];

          for (const entry of desired) {
            const old = oldPairs.get(entry.id);
            if (old !== undefined) {
              const oldLabel = labelOf(entry.id, kindDef.stages?.[entry.id] as { words?: unknown });
              if (oldLabel !== entry.label) {
                if (isMap(old.value)) old.value.set("words", entry.label);
                else old.value = doc.createNode({ words: entry.label }, { flow: true });
                summary.push(`Renames step “${oldLabel}” to “${entry.label}”.`);
                const autoMove = kindDef.moves?.[`to_${entry.id}`];
                if (
                  autoMove !== undefined &&
                  labelOf(`to_${entry.id}`, autoMove as { words?: unknown }) ===
                    `Move to ${oldLabel}`
                ) {
                  doc.setIn(
                    ["kinds", kindName, "moves", `to_${entry.id}`, "words"],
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
              summary.push(`Adds step “${entry.label}”.`);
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
                : `Reorders steps on ${kindDef.words?.many ?? kindName}.`,
            );
          }

          const movesMap = ensureMap(doc, ["kinds", kindName, "moves"]);
          const removedMoveIds = new Set<string>();
          const redirectMoveBy = new Map<string, string>();
          const findMoveTo = (targetStage: string): string | undefined => {
            for (const pair of movesMap.items) {
              const moveId = String((pair.key as { value?: unknown })?.value ?? pair.key);
              if (removedMoveIds.has(moveId) || !isMap(pair.value)) continue;
              const to = String(pair.value.get("to") ?? "");
              if (to === targetStage) return moveId;
            }
            return undefined;
          };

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
              const moveId = String((pair.key as { value?: unknown })?.value ?? pair.key);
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
                  pair.value.set("from", doc.createNode(keptFrom, { flow: true }));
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
                pair.value.set("from", doc.createNode(keptFrom, { flow: true }));
              }
              nextMoveItems.push(pair);
            }
            movesMap.items = nextMoveItems;

            if (removedMoveIds.size > 0) {
              // Clean removed moves out of roles.*.do and screens.*.buttons
              const rolesMap = asMap(doc, ["roles"]);
              for (const rolePair of rolesMap?.items ?? []) {
                if (!isMap(rolePair.value)) continue;
                const kindGrant = rolePair.value.get(kindName, true);
                if (!isMap(kindGrant)) continue;
                const doSeq = kindGrant.get("do", true);
                if (!isSeq(doSeq)) continue;
                const keptDo = stringList(doSeq).filter((act) => !removedMoveIds.has(act));
                kindGrant.set("do", doc.createNode(keptDo, { flow: true }));
              }
              const screensMap = asMap(doc, ["screens"]);
              for (const scrPair of screensMap?.items ?? []) {
                if (!isMap(scrPair.value)) continue;
                for (const blkPair of scrPair.value.items) {
                  if (!isMap(blkPair.value)) continue;
                  const btns = blkPair.value.get("buttons", true);
                  if (!isSeq(btns)) continue;
                  const keptBtns = stringList(btns).filter((btn) => !removedMoveIds.has(btn));
                  blkPair.value.set("buttons", doc.createNode(keptBtns, { flow: true }));
                }
              }
              // Update examples that called a removed move, tracking each alias's stage to avoid duplicate moves.
              const examplesSeq = doc.getIn(["examples"], true);
              if (isSeq(examplesSeq)) {
                const moveInfo = new Map<
                  string,
                  { readonly from: ReadonlyArray<string>; readonly to: string }
                >();
                for (const pair of movesMap.items) {
                  const id = String((pair.key as { value?: unknown })?.value ?? pair.key);
                  if (!isMap(pair.value)) continue;
                  moveInfo.set(id, {
                    from: stringList(pair.value.get("from", true)),
                    to: String(pair.value.get("to") ?? ""),
                  });
                }
                const initialStage = desired[0]?.id;
                for (const ex of examplesSeq.items) {
                  if (!isMap(ex)) continue;
                  const stepsSeq = ex.get("steps", true);
                  if (!isSeq(stepsSeq)) continue;
                  const aliasStage = new Map<string, string>();
                  const rewritten: Array<unknown> = [];
                  for (const step of stepsSeq.items) {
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
                          if (
                            replacement &&
                            info &&
                            (cur === undefined || info.from.includes(cur))
                          ) {
                            step.set("by", replacement);
                            aliasStage.set(alias, targetStage);
                            rewritten.push(step);
                          }
                        }
                        continue;
                      }
                      const info = moveInfo.get(by);
                      if (info !== undefined) {
                        if (cur !== undefined && cur === info.to && !info.from.includes(cur)) {
                          continue;
                        }
                        aliasStage.set(alias, info.to);
                      }
                    }
                    rewritten.push(step);
                  }
                  stepsSeq.items = rewritten;
                }
              }
            }
          }

          // Wire added stages into moves, roles, and examples so they are reachable and pass checks.
          if (addedEntries.length > 0) {
            const remainingOpen = openBefore.filter((id) => keptIds.has(id));
            const allOpen = [...remainingOpen, ...addedEntries.map((one) => one.id)];
            const siblingMoves = new Set<string>();
            for (const pair of movesMap.items) {
              const moveId = String((pair.key as { value?: unknown })?.value ?? pair.key);
              if (!isMap(pair.value)) continue;
              const to = String(pair.value.get("to") ?? "");
              const from = stringList(pair.value.get("from", true));
              // Skip self-only special moves like `keep: from [open] to open`.
              const isSelfOnly = from.length === 1 && from[0] === to;
              if (remainingOpen.includes(to) && !isSelfOnly) siblingMoves.add(moveId);
              if (!isSelfOnly && from.some((stage) => remainingOpen.includes(stage))) {
                const extended = [...new Set([...from, ...addedEntries.map((one) => one.id)])];
                pair.value.set("from", doc.createNode(extended, { flow: true }));
              }
            }

            const newMoveIds: Array<string> = [];
            for (const added of addedEntries) {
              const moveId = slugOf(
                `to_${added.id}`,
                new Set(
                  movesMap.items.map((p) => String((p.key as { value?: unknown })?.value ?? p.key)),
                ),
              );
              const from = allOpen.filter((stage) => stage !== added.id);
              if (from.length > 0) {
                movesMap.set(
                  moveId,
                  doc.createNode(
                    { words: `Move to ${added.label}`, from, to: added.id },
                    { flow: true },
                  ),
                );
                newMoveIds.push(moveId);
              }
            }

            // Grant the new open-stage moves to roles that already hold sibling open-stage moves.
            const rolesMap = asMap(doc, ["roles"]);
            for (const rolePair of rolesMap?.items ?? []) {
              if (!isMap(rolePair.value)) continue;
              const kindGrant = rolePair.value.get(kindName, true);
              if (!isMap(kindGrant)) continue;
              const doSeq = kindGrant.get("do", true);
              if (!isSeq(doSeq)) continue;
              const acts = stringList(doSeq);
              if (acts.some((act) => siblingMoves.has(act))) {
                kindGrant.set(
                  "do",
                  doc.createNode([...new Set([...acts, ...newMoveIds])], { flow: true }),
                );
              }
            }

            // Exercise newly added open stages in an existing example that moves this kind through open stages.
            const examplesSeq = doc.getIn(["examples"], true);
            if (isSeq(examplesSeq) && newMoveIds.length > 0) {
              let inserted = false;
              for (const ex of examplesSeq.items) {
                if (inserted || !isMap(ex)) continue;
                const stepsSeq = ex.get("steps", true);
                if (!isSeq(stepsSeq)) continue;
                let lastIdx = -1;
                let targetAlias: string | undefined;
                for (let i = 0; i < stepsSeq.items.length; i += 1) {
                  const step = stepsSeq.items[i];
                  if (!isMap(step) || !step.has("move")) continue;
                  const by = String(step.get("by") ?? "");
                  if (siblingMoves.has(by)) {
                    lastIdx = i;
                    targetAlias = String(step.get("move") ?? "");
                  }
                }
                if (lastIdx !== -1 && targetAlias) {
                  const afterStep = stepsSeq.items[lastIdx + 1];
                  const hasExpect = isMap(afterStep) && afterStep.has("expect");
                  const expectTemplate = hasExpect
                    ? afterStep.toJS(doc)
                    : { expect: { [`${targetAlias}.done`]: false } };
                  const extra = newMoveIds.flatMap((moveId) => [
                    doc.createNode({ move: targetAlias, by: moveId }, { flow: true }),
                    doc.createNode(expectTemplate, { flow: true }),
                  ]);
                  stepsSeq.items.splice(hasExpect ? lastIdx + 2 : lastIdx + 1, 0, ...extra);
                  inserted = true;
                }
              }
            }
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
        setFlowList(doc, ["kinds", kindName, "fields", fieldName, "of"], deduped);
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
                      if (nextVal === null) expectMap.delete(key);
                      else expectMap.set(key, nextVal);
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
          const formula = kindDef.values?.[bucket.name];
          if (formula === undefined) continue;
          const next = replaceNumbers(formula, bucket.edits);
          if (next.changed) doc.setIn(["kinds", kindName, "values", bucket.name], next.formula);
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
        blockNode.set("words", blockPatch.label);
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
        blockNode.set(key, doc.createNode(deduped, { flow: true }));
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
