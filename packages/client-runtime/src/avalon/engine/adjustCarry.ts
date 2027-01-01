import type { AvalonEngineAdjustView } from "@t3tools/contracts/avalonEngineAdjust";

import {
  avalonAdjustBlockKey,
  avalonAdjustEdits,
  avalonAdjustPatch,
  type AvalonAdjustEdits,
  type AvalonAdjustKindEdits,
  type AvalonAdjustStep,
} from "./adjustEdit.ts";
import { avalonReadNumber } from "./forms.ts";

/** What is live where both changed something: its words, a rule with its number, or null for the icon. */
export type AvalonAdjustTheirs =
  | string
  | null
  | { readonly rule: string; readonly value: number; readonly unit?: string | undefined };

/** What someone else's new version did to what an owner was still typing. */
export interface AvalonAdjustMoved {
  /** What both changed, as it is live now, by place. Saving puts the owner's over it. */
  readonly theirs: Readonly<Record<string, AvalonAdjustTheirs>>;
  /** What they had changed that isn't there any more. */
  readonly gone: ReadonlyArray<string>;
}

/** What is written at each place `theirs` names. */
const writtenAt = (edits: AvalonAdjustEdits): Readonly<Record<string, string>> =>
  Object.fromEntries([
    ["name", edits.name.trim()],
    ["icon", edits.icon],
    ...Object.entries(edits.kinds).flatMap(([name, kind]) => {
      const at = (part: string, words: string) => [`${name}\0${part}`, words.trim()] as const;
      const each = (part: string, labels: Readonly<Record<string, string>>) =>
        Object.entries(labels).map(([id, label]) => at(`${part}\0${id}`, label));
      return [
        at("one", kind.one),
        at("many", kind.many),
        at("add", kind.add),
        ...each("field", kind.fieldLabels),
        ...each("move", kind.moveLabels),
        at("stages", kind.stages.map((one) => one.key).join("\0")),
        ...kind.stages.map((one) => at(`stages\0${one.key}`, one.label)),
        ...Object.entries(kind.choices).map(([field, options]) =>
          at(`choices\0${field}`, options.join("\0")),
        ),
        ...Object.entries(kind.numbers).map(([id, { value, say = "" }]) =>
          at(`number\0${id}`, `${avalonReadNumber(value) ?? value}\0${say.trim()}`),
        ),
      ];
    }),
    ...Object.entries(edits.blocks).flatMap(([key, { label, shown }]) => [
      [`block\0${key}`, label.trim()] as const,
      [`block\0${key}\0shown`, shown.join("\0")] as const,
    ]),
  ]);

/** What of `theirs` a save would still replace: they may have typed what is live since, or nothing. */
export function avalonAdjustReplaces(
  theirs: AvalonAdjustMoved["theirs"],
  edits: AvalonAdjustEdits,
  now: AvalonEngineAdjustView,
): AvalonAdjustMoved["theirs"] {
  const mine = writtenAt(edits);
  const live = writtenAt(avalonAdjustEdits(now));
  return Object.fromEntries(
    Object.entries(theirs).filter(([place]) => mine[place] !== "" && mine[place] !== live[place]),
  );
}

/** An ordered list both may have added to, taken from and moved around in. */
function mergedList(
  was: ReadonlyArray<string>,
  mine: ReadonlyArray<string>,
  now: ReadonlyArray<string>,
) {
  const inWas = new Set(was);
  const inMine = new Set(mine);
  const inNow = new Set(now);
  const stayed = (list: ReadonlyArray<string>) =>
    list.filter((one) => inWas.has(one) && inMine.has(one) && inNow.has(one)).join("\0");
  const isMoved = stayed(mine) !== stayed(was);
  const [base, other] = isMoved ? [mine, now] : [now, mine];
  const inOther = new Set(other);
  const list = base.filter((one) => inOther.has(one) || !inWas.has(one));
  // What only the other one added stands after what it stood after there.
  for (const [at, one] of other.entries()) {
    if (inWas.has(one) || list.includes(one)) continue;
    const before = other.slice(0, at).findLast((item) => list.includes(item));
    list.splice(before === undefined ? 0 : list.indexOf(before) + 1, 0, one);
  }
  return {
    list,
    bothMoved: isMoved && stayed(now) !== stayed(was) && stayed(now) !== stayed(mine),
  };
}

/**
 * What an owner typed on `was`, on top of `now`, which someone put live meanwhile. Whatever only one
 * of them changed is as they left it. Where both did, the owner's stays and `theirs` says what is live.
 * `sent` is what the owner saved on `was` just before: only what they typed after it is theirs to keep.
 */
export function avalonAdjustCarried(
  was: AvalonEngineAdjustView,
  edits: AvalonAdjustEdits,
  now: AvalonEngineAdjustView,
  sent?: AvalonAdjustEdits,
): { readonly edits: AvalonAdjustEdits; readonly moved: AvalonAdjustMoved } {
  const theirs: Record<string, AvalonAdjustTheirs> = {};
  const gone = new Set<string>();
  const before = sent ?? avalonAdjustEdits(was);
  const live = avalonAdjustEdits(now);
  const typed = avalonAdjustPatch(was, edits);

  const words = (
    place: string,
    old: string,
    mine: string,
    next: string,
    say: AvalonAdjustTheirs = next,
  ) => {
    // As a save reads it: a space a keyboard added is no change.
    if (mine === old || mine.trim() === old) return next;
    if (mine.trim() !== "" && next !== old && next !== mine.trim()) theirs[place] = say;
    return mine;
  };
  const labels = (
    place: string,
    old: Readonly<Record<string, string>>,
    mine: Readonly<Record<string, string>>,
    next: Readonly<Record<string, string>>,
  ) => {
    for (const [id, label] of Object.entries(old))
      if (next[id] === undefined && mine[id] !== undefined && mine[id] !== label) gone.add(label);
    return Object.fromEntries(
      Object.entries(next).map(([id, label]) => [
        id,
        words(`${place}\0${id}`, old[id] ?? label, mine[id] ?? old[id] ?? label, label),
      ]),
    );
  };

  const stages = (
    place: string,
    old: AvalonAdjustKindEdits,
    mine: AvalonAdjustKindEdits,
    next: AvalonAdjustKindEdits,
  ): ReadonlyArray<AvalonAdjustStep> => {
    const byKey = (kind: AvalonAdjustKindEdits) =>
      new Map(kind.stages.map((one) => [one.key, one]));
    const [oldBy, mineBy, nextBy] = [byKey(old), byKey(mine), byKey(next)];
    for (const [key, { label }] of oldBy) {
      const left = mineBy.get(key);
      const there = nextBy.get(key);
      if (there === undefined && left !== undefined && left.label !== label) gone.add(label);
      // Taken out here, and given another name there.
      if (left === undefined && there !== undefined && there.label !== label)
        theirs[`${place}\0${key}`] = there.label;
    }
    const keys = (kind: AvalonAdjustKindEdits) => kind.stages.map((one) => one.key);
    const { list, bothMoved } = mergedList(keys(old), keys(mine), keys(next));
    if (bothMoved) theirs[place] = next.stages.map((one) => one.label).join(", ");
    return list.flatMap((key) => {
      const own = mineBy.get(key);
      const there = nextBy.get(key);
      const one = there ?? own;
      if (one === undefined) return [];
      if (own === undefined || there === undefined) return [one];
      const label = words(
        `${place}\0${key}`,
        oldBy.get(key)?.label ?? there.label,
        own.label,
        there.label,
      );
      return [{ ...there, label }];
    });
  };

  const kinds = now.kinds.map((kind): [string, AvalonAdjustKindEdits] => {
    const old = before.kinds[kind.kind];
    const mine = edits.kinds[kind.kind];
    const next = live.kinds[kind.kind]!;
    if (old === undefined || mine === undefined) return [kind.kind, next];
    const at = (part: string) => `${kind.kind}\0${part}`;
    const fields = was.kinds.find((one) => one.kind === kind.kind)?.fields ?? [];
    for (const { name, label } of fields)
      if (
        next.choices[name] === undefined &&
        ((mine.newChoices[name] ?? "").trim() !== "" ||
          (mine.choices[name] ?? []).join("\0") !== (old.choices[name] ?? []).join("\0"))
      )
        gone.add(label);
    for (const [id, { value, say }] of Object.entries(old.numbers)) {
      const left = mine.numbers[id];
      const label = was.kinds
        .find((one) => one.kind === kind.kind)
        ?.numbers.find((one) => one.id === id)?.label;
      if (
        next.numbers[id] === undefined &&
        label !== undefined &&
        (left?.value !== value || left.say !== say)
      )
        gone.add(label);
    }
    return [
      kind.kind,
      {
        ...mine,
        one: words(at("one"), old.one, mine.one, next.one),
        many: words(at("many"), old.many, mine.many, next.many),
        add: words(at("add"), old.add, mine.add, next.add),
        fieldLabels: labels(at("field"), old.fieldLabels, mine.fieldLabels, next.fieldLabels),
        moveLabels: labels(at("move"), old.moveLabels, mine.moveLabels, next.moveLabels),
        // One more that went with that save is there by now.
        newStep: mine.newStep === old.newStep ? "" : mine.newStep,
        newChoices: Object.fromEntries(
          Object.entries(mine.newChoices).filter(([field, text]) => text !== old.newChoices[field]),
        ),
        stages: stages(at("stages"), old, mine, next),
        choices: Object.fromEntries(
          Object.entries(next.choices).map(([field, options]) => {
            const { list, bothMoved } = mergedList(
              old.choices[field] ?? options,
              mine.choices[field] ?? options,
              options,
            );
            if (bothMoved) theirs[at(`choices\0${field}`)] = options.join(", ");
            return [field, list];
          }),
        ),
        numbers: Object.fromEntries(
          kind.numbers.map(({ id, label, value, say, unit }) => {
            const own = mine.numbers[id];
            const had = old.numbers[id];
            const there = next.numbers[id]!;
            if (own === undefined || had === undefined) return [id, there];
            const place = at(`number\0${id}`);
            const told = { rule: say ?? label, value, unit };
            return [
              id,
              {
                value: words(place, had.value, own.value, there.value, told),
                say:
                  own.say === undefined || had.say === undefined || there.say === undefined
                    ? there.say
                    : words(place, had.say, own.say, there.say, told),
              },
            ];
          }),
        ),
      },
    ];
  });

  const blocks = now.screens.flatMap((screen) =>
    screen.blocks.map((block) => {
      const key = avalonAdjustBlockKey(screen.screen, block.id);
      const old = before.blocks[key];
      const mine = edits.blocks[key];
      const next = live.blocks[key]!;
      if (old === undefined || mine === undefined) return [key, next] as const;
      const names = new Map(block.available.map((one) => [one.name, one.label]));
      const { list, bothMoved } = mergedList(old.shown, mine.shown, next.shown);
      if (bothMoved)
        theirs[`block\0${key}\0shown`] = next.shown
          .map((name) => names.get(name) ?? name)
          .join(", ");
      return [
        key,
        {
          label: words(`block\0${key}`, old.label, mine.label, next.label),
          shown: list.filter((name) => names.has(name) || next.shown.includes(name)),
        },
      ] as const;
    }),
  );

  for (const { kind } of typed?.kinds ?? [])
    if (live.kinds[kind] === undefined) gone.add(before.kinds[kind]?.many ?? kind);
  for (const { screen, block } of typed?.blocks ?? []) {
    const key = avalonAdjustBlockKey(screen, block);
    if (live.blocks[key] === undefined) gone.add(before.blocks[key]?.label ?? block);
  }
  const isIconMine = edits.icon !== before.icon;
  if (isIconMine && live.icon !== before.icon && live.icon !== edits.icon) theirs.icon = null;

  const name = words("name", before.name, edits.name, live.name);
  // In a draft that waits, what was sent isn't live, and what nobody changed there is nobody's.
  const wasAt = writtenAt(avalonAdjustEdits(was));
  const liveAt = writtenAt(live);
  const changed = Object.entries(theirs).filter(
    ([place]) => sent === undefined || wasAt[place] !== liveAt[place],
  );

  return {
    edits: {
      name,
      icon: isIconMine ? edits.icon : live.icon,
      kinds: Object.fromEntries(kinds),
      blocks: Object.fromEntries(blocks),
    },
    moved: { theirs: Object.fromEntries(changed), gone: [...gone] },
  };
}
