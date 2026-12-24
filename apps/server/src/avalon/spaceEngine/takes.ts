// takes.ts: what the app files by itself, and what a kind has to say to be given it (`takes`).
import type { C, CKind, Def, T } from "./lang.ts";
import { near, Problem } from "./parse.ts";

type Slot = {
  /** The types of field that can hold it, a move of the kind, or a choice of the field in another slot. */
  readonly is: ReadonlyArray<T["t"]> | "move" | { readonly choiceOf: string };
  readonly need?: true;
};
type Intake = {
  /** As a person says it. */
  readonly words: string;
  /** Only one kind in a company can take it, or nobody could say where it went. */
  readonly one?: true;
  readonly slots: Readonly<Record<string, Slot>>;
};
const TAKES: Readonly<Record<string, Intake>> = {
  bills: {
    words: "new bills",
    one: true,
    slots: {
      amount: { is: ["money"], need: true },
      day: { is: ["date"], need: true },
      from: { is: ["text"], need: true },
      title: { is: ["text"] },
      file: { is: ["file", "files"] },
      tax: { is: ["money"] },
      category: { is: ["choice"] },
      due: { is: ["date"] },
      payer: { is: ["person"] },
      payback: { is: ["choice"] },
      notes: { is: ["text"] },
      owner: { is: ["person"] },
      void_move: { is: "move" },
    },
  },
  sent_mail: {
    words: "sent mail",
    slots: {
      about: { is: ["link"], need: true },
      contact: { is: ["link"] },
      how: { is: ["choice", "text"] },
      how_is: { is: { choiceOf: "how" } },
      at: { is: ["date"] },
      what: { is: ["text"] },
    },
  },
  received_mail: {
    words: "received mail",
    slots: {
      from: { is: ["text", "texts"], need: true },
      about: { is: ["link"] },
    },
  },
};
const CALLED: Partial<Record<T["t"], string>> = {
  money: "an amount",
  date: "a date",
  text: "text",
  texts: "several texts",
  file: "a file",
  files: "files",
  choice: "a choice",
  person: "a person",
  link: "a link",
};
const has = (of: object, name: string) => Object.hasOwn(of, name);

/** "Spending (expenses)": a Space's name with the kind as it is written there. */
const placeOf = (k: CKind, defs: ReadonlyArray<Def>) =>
  `${defs.find((def) => def.space === k.space)?.name ?? k.space} (${k.name})`;

/** What is wrong with one slot, with the names that would do; undefined when nothing is. */
const wrong = (
  k: CKind,
  given: Readonly<Record<string, string>>,
  slot: string,
  { is }: Slot,
): readonly [string, ReadonlyArray<string>] | undefined => {
  const name = given[slot]!;
  if (is === "move") {
    const moves = k.d.moves ?? {};
    if (has(moves, name)) return undefined;
    return [`${k.name} has no move "${name}".`, near(name, Object.keys(moves))];
  }
  if ("choiceOf" in is) {
    const ty = k.fields[given[is.choiceOf] ?? ""]?.ty;
    if (ty === undefined) return [`Say where it goes with ${is.choiceOf} first.`, []];
    if (ty.t !== "choice" || ty.of.includes(name)) return undefined;
    return [`${given[is.choiceOf]} has no choice "${name}".`, ty.of];
  }
  const fit = Object.values(k.fields).flatMap((field) =>
    is.includes(field.ty.t) ? field.name : [],
  );
  if (fit.includes(name)) return undefined;
  if (!has(k.fields, name)) return [`${k.name} has no field "${name}".`, near(name, fit)];
  return [
    `"${name}" can't hold this. It needs ${is.map((t) => CALLED[t] ?? t).join(" or ")}.`,
    fit,
  ];
};

/** Every `takes` the app couldn't fill, or that takes what another kind already does. */
export function takesProblems(c: C, defs: ReadonlyArray<Def>): Problem[] {
  const problems: Problem[] = [];
  const add = (at: string, say: string, fits: ReadonlyArray<string> = []) =>
    void problems.push(new Problem(at, say, [...fits]));
  const taken = new Map<string, CKind>();
  for (const k of Object.values(c.kinds))
    for (const [name, given] of Object.entries(k.d.takes ?? {})) {
      const at = `kinds.${k.name}.takes.${name}`;
      if (!has(TAKES, name)) {
        add(at, `The app has nothing called "${name}" to put here.`, Object.keys(TAKES));
        continue;
      }
      const intake = TAKES[name]!;
      const first = taken.get(name);
      if (intake.one && first !== undefined) {
        add(
          at,
          `Only one place can take ${intake.words}. ${placeOf(first, defs)} and ${placeOf(k, defs)} both do, so take it out of one.`,
        );
        continue;
      }
      taken.set(name, k);
      for (const [slot, { need }] of Object.entries(intake.slots))
        if (need && !has(given, slot))
          add(at, `Say which field holds ${slot}.`, [`${slot}: a field of ${k.name}`]);
      for (const slot of Object.keys(given)) {
        if (!has(intake.slots, slot)) {
          add(
            `${at}.${slot}`,
            `"${slot}" isn't part of ${intake.words}.`,
            Object.keys(intake.slots),
          );
          continue;
        }
        const bad = wrong(k, given, slot, intake.slots[slot]!);
        if (bad !== undefined) add(`${at}.${slot}`, ...bad);
      }
    }
  return problems;
}

/** Kinds that keep an email address and don't take its mail. A numbered one is a paper, not a person. */
export function takesNotes(c: C): string[] {
  return Object.values(c.kinds).flatMap((k) => {
    const fields = Object.values(k.fields);
    const from = fields.find((field) => field.d.as === "email")?.name;
    if (from === undefined || has(k.d.takes ?? {}, "received_mail")) return [];
    if (fields.some((field) => field.d.type === "serial")) return [];
    return [
      `Mail from an address in ${k.name}.${from} counts as a stranger's. If those are people you deal with: {"set": {"kinds.${k.name}.takes.received_mail": {"from": "${from}"}}}, with "about" for the link it is about.`,
    ];
  });
}
