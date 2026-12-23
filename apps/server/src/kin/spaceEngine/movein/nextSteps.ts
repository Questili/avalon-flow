import type { BroughtOver } from "../compare/bringOver.ts";
import { stateOf } from "../compare/compare.ts";
import { type LeftOut, leftovers, type Topic } from "../compare/left.ts";
import type { CompanyDetails } from "../companyDetails.ts";
import {
  checksOf,
  cx,
  decide,
  kindOfId,
  type Cell,
  type Cmd,
  type Rec,
  type State,
} from "../engine.ts";
import type { C, Field } from "../lang.ts";
import type { OldWorld, Want } from "./readOld.ts";
import type { Back, Checked } from "./readBack.ts";

const empty = (value: unknown) =>
  value == null || value === "" || (Array.isArray(value) && value.length === 0);
/** Up to three by name, and how many more. */
const named = (names: ReadonlyArray<string>) =>
  names.length <= 3
    ? names.join(", ")
    : `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`;

/** Something of the right sort for a step to be asked with; what it has already is kept. */
const answer = (state: State, me: string, field: Field, now: Cell): Cell | undefined => {
  if (!empty(now)) return now;
  switch (field.ty.t) {
    case "text":
      return "As asked";
    case "num":
    case "money":
      return 1;
    case "date":
      return field.d.time === true ? `${state.today}T10:00` : state.today;
    case "person":
      return me;
    case "choice":
      return field.d.of?.[0] === undefined ? undefined : String(field.d.of[0]);
    case "link": {
      const { to } = field.d;
      return to === undefined ? undefined : state.by[to]?.find((one) => !one.undone)?.id;
    }
    default:
      return undefined;
  }
};

/** An issued invoice that breaks a rule already, and the owner has read how to put it right. */
const KNOWN: ReadonlySet<Topic> = new Set<Topic>(["paid_over", "credit_differs"]);

/** The moved company as the engine works on it: with its own details, and what each record did before. */
export const movedState = (c: C, brought: BroughtOver, company: CompanyDetails, now: number) => {
  const plain = stateOf(c, brought.records, brought.home, brought.zone, now);
  const from = new Map(brought.records.map((one) => [one.id, one]));
  return {
    ...plain,
    home: brought.home,
    company,
    n: Object.fromEntries(
      Object.keys(plain.by).map((kind) => [
        kind,
        Math.max(0, ...plain.by[kind]!.map((one) => Number(one.id.slice(kind.length + 1)))),
      ]),
    ),
    by: Object.fromEntries(
      Object.entries(plain.by).map(([kind, records]) => [
        kind,
        records.map((one): Rec => {
          const was = from.get(one.id)!;
          return {
            ...one,
            prevStage: was.before ?? undefined,
            anchorDay: was.anchorDay ?? undefined,
            repeated: was.repeated,
          };
        }),
      ]),
    ),
  } satisfies State;
};

export type NextSteps = Checked & {
  /** What can't be put right after the move, and can before it. */
  readonly stuck: ReadonlyArray<string>;
  /** What can still be put right where it is, for the owner to say yes to. */
  readonly asks: ReadonlyArray<LeftOut>;
};

/**
 * Every answer a record must have at its step is there, and every step its owner could take next is
 * tried on it. A refusal for something the record came with is a fault of the move: whoever opens
 * it afterwards would be stuck, and a locked one could never be put right.
 */
export const tryNextSteps = (input: {
  readonly c: C;
  readonly ownerId: string;
  readonly state: State;
  readonly leftOut: ReadonlyArray<LeftOut>;
  readonly old: OldWorld;
  readonly back: Back;
}): NextSteps => {
  const { c, ownerId, state, old, back } = input;
  const wants = new Map(old.wants.map((want) => [back.idOf(want), want] as const));
  const nameOf = (rec: Rec) => wants.get(rec.id)?.name ?? rec.id;
  /** A payment's own name is an amount and a day, so it is said with the invoice it is on. */
  const nameIn = (rec: Rec) => {
    const on = wants.get(rec.id)?.parent;
    return on == null ? nameOf(rec) : `${nameOf(rec)}, on ${on.name}`;
  };
  const told = new Set(input.leftOut.flatMap((one) => (KNOWN.has(one.topic) ? one.ids : [])));
  /** Whether the owner reads about this entry, or one it is paid or credited on, in the list. */
  const isTold = (rec: Rec): boolean => {
    const want = wants.get(rec.id);
    return want !== undefined && told.has(want.row);
  };
  const who = { id: ownerId, owner: true, roles: [] };
  const many = (kind: string) => String(c.kinds[kind]!.d.words?.many ?? kind).toLowerCase();
  const wordsOf = (field: Field) => String(field.d.words ?? field.name);
  let checked = 0;
  const wrong: Array<string> = [];
  const stuck: Array<string> = [];
  const asks = leftovers();

  /** Whether an old field somebody can still fill in is where this answer came from. */
  const fillable = (want: Want | undefined, field: string) =>
    want?.cells.get(field)?.from.some((fact) => fact.row === want.row && fact.at !== "lines") ===
    true;
  const lacking = new Set<string>();
  for (const kind of Object.values(c.kinds))
    for (const field of Object.values(kind.fields)) {
      if (field.d.need !== true && field.d.need_at === undefined) continue;
      const bare = state.by[kind.name]!.filter((rec) => {
        if (rec.undone) return false;
        if (field.d.need !== true && !field.d.need_at!.includes(rec.stage)) return false;
        checked += 1;
        return empty(rec.f[field.name]);
      });
      if (bare.length === 0) continue;
      for (const rec of bare) lacking.add(rec.id);
      const theirs = bare.every((rec) => fillable(wants.get(rec.id), field.name));
      const said = `${bare.length} ${many(kind.name)} came over without "${wordsOf(field)}", and no step can be taken on them until it is there: ${named(bare.map(nameOf))}.`;
      if (theirs)
        stuck.push(`${said} Fill it in on each in the version you use today, then rehearse again.`);
      else wrong.push(said);
    }

  const x = cx(c, state);
  /** Whether nobody can change it, by itself or through what it belongs to. */
  const shut = (rec: Rec): boolean => {
    const kind = c.kinds[rec.kind]!;
    const above = kind.part === undefined ? undefined : rec.f[kind.part.field];
    const up =
      above == null
        ? undefined
        : state.by[kindOfId(String(above))]!.find((one) => one.id === above);
    return (
      kind.d.posted === true ||
      kind.d.stages?.[rec.stage]?.locks === true ||
      (up !== undefined && shut(up))
    );
  };
  for (const check of checksOf(c).all) {
    const bad = state.by[check.kind]!.filter(
      // A line of a confirmed statement can't be changed by design; nothing is wrong with it.
      (rec) => !rec.undone && rec.kind !== "bank_lines" && check.bad(x, rec),
    );
    const open = bad.filter((rec) => !shut(rec) || isTold(rec));
    for (const rec of open) asks.leave("asks_first", rec.id, `${nameOf(rec)}: ${check.say}`);
    const closed = bad.filter((rec) => !open.includes(rec) && !lacking.has(rec.id));
    if (closed.length > 0)
      stuck.push(
        `${closed.length} ${many(check.kind)} can't be changed after the move and would break a rule already ("${check.say}"): ${named(closed.map(nameIn))}. Put them right in the version you use today, then rehearse again.`,
      );
  }

  const refused = new Map<string, Set<string>>();
  const attempt = (
    rec: Rec,
    step: string,
    commands: ReadonlyArray<Cmd>,
    asked: ReadonlySet<string>,
  ) => {
    checked += 1;
    const said = decide(c, state, who, commands);
    if (!("no" in said)) return;
    const brings =
      said.rule === "type" ||
      said.rule === "currency" ||
      (said.rule === "needs" && !asked.has(said.field ?? ""));
    if (!brings) return;
    const why = `${step} ${many(rec.kind)} is refused with "${said.no}"`;
    refused.set(why, (refused.get(why) ?? new Set()).add(nameOf(rec)));
  };
  for (const kind of Object.values(c.kinds)) {
    if (kind.part !== undefined || kind.d.posted === true) continue;
    for (const rec of state.by[kind.name]!) {
      // One that lacks an answer is named above, and would only be named again at every step.
      if (rec.undone || lacking.has(rec.id)) continue;
      const stage = kind.d.stages?.[rec.stage];
      if (stage?.locks !== true)
        attempt(rec, "Changing", [{ do: "edit", id: rec.id, with: {} }], new Set());
      for (const [by, move] of Object.entries(kind.d.moves ?? {})) {
        if (!move.from.includes(rec.stage)) continue;
        const asks = move.asks ?? [];
        const given = Object.fromEntries(
          asks.flatMap((name) => {
            const field = kind.fields[name];
            const value =
              field === undefined ? undefined : answer(state, ownerId, field, rec.f[name] ?? null);
            return value === undefined ? [] : [[name, value]];
          }),
        );
        attempt(
          rec,
          `"${String(move.words ?? by)}" on`,
          [{ do: "move", id: rec.id, by, with: given }],
          new Set(asks),
        );
      }
      if (kind.name === "invoices" && rec.stage === "issued")
        attempt(
          rec,
          "Recording a payment on",
          [
            {
              do: "add",
              kind: "payments",
              with: { invoice: rec.id, how: "money received", amount: 1, paid_on: state.today },
            },
          ],
          new Set(),
        );
    }
  }
  for (const [why, names] of refused) wrong.push(`${why}: ${named([...names])}`);
  return { checked, wrong, stuck, asks: asks.all() };
};
