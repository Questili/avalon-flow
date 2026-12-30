import type {
  AvalonEngineAdjustBlockPatch,
  AvalonEngineAdjustField,
  AvalonEngineAdjustKind,
  AvalonEngineAdjustKindPatch,
  AvalonEngineAdjustNumber,
  AvalonEngineAdjustPatch,
  AvalonEngineAdjustView,
} from "@t3tools/contracts/avalonEngineAdjust";
import type { AvalonEngineIcon } from "@t3tools/contracts/avalonEngineIcon";

import { avalonReadNumber } from "./forms.ts";

/** What the contract takes. */
export const AVALON_ADJUST_STEPS_MOST = 20;
export const AVALON_ADJUST_CHOICES_MOST = 40;

export interface AvalonAdjustStep {
  readonly key: string;
  /** Not set on one that was just added. */
  readonly id?: string;
  readonly label: string;
}

export interface AvalonAdjustKindEdits {
  readonly one: string;
  readonly many: string;
  readonly add: string;
  readonly fieldLabels: Readonly<Record<string, string>>;
  readonly moveLabels: Readonly<Record<string, string>>;
  readonly stages: ReadonlyArray<AvalonAdjustStep>;
  /** Where the records of a removed step go. */
  readonly stageMoves: Readonly<Record<string, string>>;
  readonly choices: Readonly<Record<string, ReadonlyArray<string>>>;
  /** What records with a removed choice say instead, by `avalonAdjustChoiceKey`; null is blank. */
  readonly choiceMoves: Readonly<Record<string, string | null>>;
  /** One more step, or one more choice by its field, typed and not added yet. */
  readonly newStep: string;
  readonly newChoices: Readonly<Record<string, string>>;
  readonly numbers: Readonly<
    Record<string, { readonly value: string; readonly say: string | undefined }>
  >;
}

export interface AvalonAdjustBlockEdits {
  readonly label: string;
  readonly shown: ReadonlyArray<string>;
}

/** Everything an owner has typed into a Space's settings and not saved yet. */
export interface AvalonAdjustEdits {
  readonly name: string;
  readonly icon: AvalonEngineIcon;
  readonly kinds: Readonly<Record<string, AvalonAdjustKindEdits>>;
  readonly blocks: Readonly<Record<string, AvalonAdjustBlockEdits>>;
}

export const avalonAdjustBlockKey = (screen: string, block: string) => `${screen}\0${block}`;
export const avalonAdjustChoiceKey = (field: string, option: string) => `${field}\0${option}`;

const iconIn = (view: AvalonEngineAdjustView) => view.icon ?? "squares";

export function avalonAdjustEdits(view: AvalonEngineAdjustView): AvalonAdjustEdits {
  return {
    name: view.name,
    icon: iconIn(view),
    kinds: Object.fromEntries(
      view.kinds.map((kind): [string, AvalonAdjustKindEdits] => [
        kind.kind,
        {
          one: kind.one,
          many: kind.many,
          add: kind.add,
          fieldLabels: Object.fromEntries(kind.fields.map((one) => [one.name, one.label])),
          moveLabels: Object.fromEntries(kind.moves.map((one) => [one.id, one.label])),
          stages: kind.stages.map((one) => ({ key: `id:${one.id}`, id: one.id, label: one.label })),
          stageMoves: {},
          choices: Object.fromEntries(
            kind.fields.flatMap(({ name, choices }) =>
              choices === undefined ? [] : [[name, choices.map((one) => one.id)]],
            ),
          ),
          choiceMoves: {},
          newStep: "",
          newChoices: {},
          numbers: Object.fromEntries(
            kind.numbers.map((one) => [one.id, { value: String(one.value), say: one.say }]),
          ),
        },
      ]),
    ),
    blocks: Object.fromEntries(
      view.screens.flatMap((screen) =>
        screen.blocks.map((block): [string, AvalonAdjustBlockEdits] => [
          avalonAdjustBlockKey(screen.screen, block.id),
          { label: block.label, shown: block.shown },
        ]),
      ),
    ),
  };
}

/** The new words, unless they are blank or the same: a blank line changes nothing. */
const changed = (next: string | undefined, was: string): string | undefined => {
  const text = next?.trim() ?? "";
  return text === "" || text === was ? undefined : text;
};

const relabelled = (
  labels: Readonly<Record<string, string>>,
  was: ReadonlyArray<readonly [id: string, label: string]>,
) => {
  const next = was.flatMap(([id, label]) => {
    const text = changed(labels[id], label);
    return text === undefined ? [] : [[id, text] as const];
  });
  return next.length === 0 ? undefined : Object.fromEntries(next);
};

/** Leaves out what isn't set, so a patch says only what changed. */
const only = <A extends object>(patch: { readonly [K in keyof A]: A[K] | undefined }): A | null => {
  const set = Object.entries(patch).filter(([, value]) => value !== undefined);
  return set.length === 0 ? null : (Object.fromEntries(set) as A);
};

function stagesOf(kind: AvalonEngineAdjustKind, edits: AvalonAdjustKindEdits) {
  const was = new Map(kind.stages.map((one) => [one.id, one.label]));
  const stages = edits.stages.flatMap(({ id, label }) => {
    const text = label.trim() || (id === undefined ? "" : (was.get(id) ?? ""));
    return text === "" ? [] : [{ ...(id === undefined ? {} : { id }), label: text }];
  });
  const same =
    stages.length === kind.stages.length &&
    stages.every((one, at) => one.id === kind.stages[at]?.id && one.label === was.get(one.id!));
  if (same) return {};
  const kept = new Set(stages.map((one) => one.id));
  const stageMoves = kind.stages.flatMap(({ id }) => {
    const to = edits.stageMoves[id];
    return kept.has(id) || to === undefined || !kept.has(to) ? [] : [{ from: id, to }];
  });
  return { stages, ...(stageMoves.length === 0 ? {} : { stageMoves }) };
}

function choicesOf(kind: AvalonEngineAdjustKind, edits: AvalonAdjustKindEdits) {
  const changes = kind.fields.flatMap(({ name: field, choices = [] }) => {
    const was = choices.map((one) => one.id);
    const options = edits.choices[field] ?? was;
    if (options.length === 0 || options.join("\0") === was.join("\0")) return [];
    const moves = was.flatMap((from) => {
      const to = edits.choiceMoves[avalonAdjustChoiceKey(field, from)];
      return options.includes(from) || to === undefined || (to !== null && !options.includes(to))
        ? []
        : [{ field, from, to }];
    });
    return [{ edit: { field, options }, moves }];
  });
  const choiceMoves = changes.flatMap((one) => one.moves);
  return {
    ...(changes.length === 0 ? {} : { choices: changes.map((one) => one.edit) }),
    ...(choiceMoves.length === 0 ? {} : { choiceMoves }),
  };
}

function numbersOf(kind: AvalonEngineAdjustKind, edits: AvalonAdjustKindEdits) {
  const numbers = kind.numbers.flatMap(({ id, value: was, say: said }) => {
    const { value: typed = "", say: told } = edits.numbers[id] ?? {};
    const value = avalonReadNumber(typed) ?? was;
    const say = said === undefined ? undefined : changed(told, said);
    return value === was && say === undefined
      ? []
      : [{ id, value, ...(said === undefined ? {} : { say: say ?? said }) }];
  });
  return numbers.length === 0 ? {} : { numbers };
}

/** What the edits change, as the host takes it, or null when they change nothing. */
export function avalonAdjustPatch(
  view: AvalonEngineAdjustView,
  edits: AvalonAdjustEdits,
): AvalonEngineAdjustPatch | null {
  const kinds = view.kinds.flatMap((kind): ReadonlyArray<AvalonEngineAdjustKindPatch> => {
    const typed = edits.kinds[kind.kind];
    if (typed === undefined) return [];
    // Saving takes what was typed for one more, added by hand or not.
    const mine = avalonChoiceFields(kind).reduce(
      (all, field) => avalonAddChoice(field, all),
      avalonAddStep(kind, typed),
    );
    const patch = only<Omit<AvalonEngineAdjustKindPatch, "kind">>({
      one: changed(mine.one, kind.one),
      many: changed(mine.many, kind.many),
      add: changed(mine.add, kind.add),
      fieldLabels: relabelled(
        mine.fieldLabels,
        kind.fields.map((one) => [one.name, one.label]),
      ),
      moveLabels: relabelled(
        mine.moveLabels,
        kind.moves.map((one) => [one.id, one.label]),
      ),
      ...stagesOf(kind, mine),
      ...choicesOf(kind, mine),
      ...numbersOf(kind, mine),
    });
    return patch === null ? [] : [{ kind: kind.kind, ...patch }];
  });
  const blocks = view.screens.flatMap(({ screen, blocks: all }) =>
    all.flatMap((block): ReadonlyArray<AvalonEngineAdjustBlockPatch> => {
      const mine = edits.blocks[avalonAdjustBlockKey(screen, block.id)];
      if (mine === undefined) return [];
      const patch = only<Omit<AvalonEngineAdjustBlockPatch, "screen" | "block">>({
        label: changed(mine.label, block.label),
        shown:
          mine.shown.length === 0 || mine.shown.join() === block.shown.join()
            ? undefined
            : mine.shown,
      });
      return patch === null ? [] : [{ screen, block: block.id, ...patch }];
    }),
  );
  return only<AvalonEngineAdjustPatch>({
    name: changed(edits.name, view.name),
    icon: edits.icon === iconIn(view) ? undefined : edits.icon,
    kinds: kinds.length === 0 ? undefined : kinds,
    blocks: blocks.length === 0 ? undefined : blocks,
  });
}

/** The list with one of its items moved to another place in it. */
export function avalonMoved<A>(
  items: ReadonlyArray<A>,
  from: number,
  to: number,
): ReadonlyArray<A> {
  const moved = items[from];
  if (moved === undefined || to < 0 || to >= items.length || from === to) return items;
  const rest = items.filter((_, at) => at !== from);
  return [...rest.slice(0, to), moved, ...rest.slice(to)];
}

/** A new step stands before the first one that finishes a record. */
export function avalonAddStep(
  kind: AvalonEngineAdjustKind,
  edits: AvalonAdjustKindEdits,
): AvalonAdjustKindEdits {
  const label = edits.newStep.trim();
  if (label === "" || edits.stages.length >= AVALON_ADJUST_STEPS_MOST) return edits;
  const done = new Set(kind.stages.flatMap((one) => (one.done ? [one.id] : [])));
  const first = edits.stages.findIndex((one) => one.id !== undefined && done.has(one.id));
  const at = first === -1 ? edits.stages.length : first;
  let nth = 1;
  while (edits.stages.some((one) => one.key === `new:${nth}`)) nth += 1;
  return {
    ...edits,
    newStep: "",
    stages: [...edits.stages.slice(0, at), { key: `new:${nth}`, label }, ...edits.stages.slice(at)],
  };
}

/** Takes a step out. Records at it are first offered the step that asks nothing more of them. */
export function avalonRemoveStep(
  kind: AvalonEngineAdjustKind,
  edits: AvalonAdjustKindEdits,
  key: string,
): AvalonAdjustKindEdits {
  const gone = edits.stages.find((one) => one.key === key);
  const stages = edits.stages.filter((one) => one.key !== key);
  const was = kind.stages.find((one) => one.id === gone?.id);
  const to =
    was === undefined || was.records === 0
      ? undefined
      : stages.find(({ id }) => kind.stages.find((one) => one.id === id)?.canReceive === true)?.id;
  return {
    ...edits,
    stages,
    stageMoves:
      was === undefined || to === undefined
        ? edits.stageMoves
        : { ...edits.stageMoves, [was.id]: to },
  };
}

/** Removed steps that still have records, and the steps those can go to. */
export function avalonStepsLeft(kind: AvalonEngineAdjustKind, edits: AvalonAdjustKindEdits) {
  const kept = new Set(edits.stages.map((one) => one.id));
  const locked = new Set(kind.stages.flatMap((one) => (one.locks ? [one.id] : [])));
  return {
    removed: kind.stages.filter((one) => !kept.has(one.id) && one.records > 0),
    takes: edits.stages.flatMap(({ id, label }) =>
      id === undefined || locked.has(id) ? [] : [{ id, label }],
    ),
  };
}

/** The fields whose choices an owner writes; a plain yes or no isn't one. */
export const avalonChoiceFields = (kind: AvalonEngineAdjustKind) =>
  kind.fields.filter(
    ({ auto, choices }) =>
      choices !== undefined &&
      !auto &&
      !(choices.length === 2 && choices.every(({ id }) => id === "yes" || id === "no")),
  );

/** A choice as people read it. One added here is its own words already. */
export const avalonChoiceLabel = (field: AvalonEngineAdjustField, id: string) =>
  (field.type._tag === "choice" ? field.type.of.find((one) => one.id === id)?.label : undefined) ??
  id;

/** Whether these words can be one more choice: not blank, not there yet, and with room for it. */
export const avalonMayAddChoice = (options: ReadonlyArray<string>, words: string) =>
  words.trim() !== "" &&
  options.length < AVALON_ADJUST_CHOICES_MOST &&
  !options.includes(words.trim());

export function avalonAddChoice(
  field: AvalonEngineAdjustField,
  edits: AvalonAdjustKindEdits,
): AvalonAdjustKindEdits {
  const words = edits.newChoices[field.name] ?? "";
  const options = edits.choices[field.name] ?? [];
  if (!avalonMayAddChoice(options, words)) return edits;
  return {
    ...edits,
    choices: { ...edits.choices, [field.name]: [...options, words.trim()] },
    newChoices: { ...edits.newChoices, [field.name]: "" },
  };
}

/** Takes a choice out. Records that have it go blank, or to the first left where one is needed. */
export function avalonRemoveChoice(
  field: AvalonEngineAdjustField,
  edits: AvalonAdjustKindEdits,
  option: string,
): AvalonAdjustKindEdits {
  const options = (edits.choices[field.name] ?? []).filter((one) => one !== option);
  const used = (field.choices ?? []).some((one) => one.id === option && one.records > 0);
  return {
    ...edits,
    choices: { ...edits.choices, [field.name]: options },
    choiceMoves: used
      ? {
          ...edits.choiceMoves,
          [avalonAdjustChoiceKey(field.name, option)]: field.need ? (options[0] ?? null) : null,
        }
      : edits.choiceMoves,
  };
}

/** Removed choices that records still have. */
export const avalonChoicesLeft = (field: AvalonEngineAdjustField, edits: AvalonAdjustKindEdits) =>
  (field.choices ?? []).filter(
    (one) => one.records > 0 && !(edits.choices[field.name] ?? []).includes(one.id),
  );

/** The rule itself, where another number has the same words over it and they can't be told apart. */
export const avalonNumberRule = (kind: AvalonEngineAdjustKind, number: AvalonEngineAdjustNumber) =>
  kind.numbers.some((one) => one !== number && one.label === number.label)
    ? number.formula
    : undefined;

/** A new number in a rule. What the rule tells people says it too, until someone rewrites that. */
export function avalonSetNumber(
  number: AvalonEngineAdjustNumber,
  edits: AvalonAdjustKindEdits,
  value: string,
): AvalonAdjustKindEdits {
  const told = edits.numbers[number.id]?.say ?? number.say;
  const was = edits.numbers[number.id]?.value ?? String(number.value);
  const said = (typed: string) => {
    const read = avalonReadNumber(typed);
    return number.say?.replace(
      new RegExp(`(?<![\\d.])${String(number.value).replace(".", "\\.")}(?![\\d]|\\.\\d)`),
      String(read ?? number.value),
    );
  };
  return {
    ...edits,
    numbers: {
      ...edits.numbers,
      [number.id]: { value, say: told === said(was) ? said(value) : told },
    },
  };
}
