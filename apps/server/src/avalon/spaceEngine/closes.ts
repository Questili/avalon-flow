// closes.ts: a stage that shuts records of other kinds, as a closed month does its entries. What it adds
// up must then stay as it was, so a definition where something else could move it is refused here.
import { print } from "./formula.ts";
import {
  inside,
  setOutside,
  takenBy,
  walk,
  whoSet,
  type C,
  type CKind,
  type ClosesDef,
  type Closing,
  type Node,
} from "./lang.ts";
import { near, Problem } from "./parse.ts";

type Kinds = Record<string, CKind>;
type Agg = Extract<Node, { op: "agg" }>;
/** The name a refusal by a closing goes by, as `unique` is for its rule. */
export const CLOSED = "closed";
const written = (n: Node | undefined) => JSON.stringify(n);
const placeOf = (kind: string, stage: string) => `kinds.${kind}.stages.${stage}.closes`;
const closesOf = (k: CKind): ReadonlyArray<readonly [string, ClosesDef]> =>
  Object.entries(k.d.stages ?? {}).flatMap(([stage, one]) =>
    one?.closes ? [[stage, one.closes] as const] : [],
  );

/** Puts each closing on the kinds it shuts. */
export function closingsOf(
  kinds: Kinds,
  lang: {
    readonly guard: <X>(f: () => X) => X | undefined;
    readonly declared: (kind: string, to: string, place: string) => void;
    readonly formula: (src: string, place: string, kind: string) => Node;
    /** A test on one kind that reads another as `this`. */
    readonly test: (src: string, place: string, kind: string, outer: string) => Node;
  },
): void {
  for (const k of Object.values(kinds))
    for (const [stage, x] of closesOf(k)) {
      const place = placeOf(k.name, stage);
      const day = (name: string | undefined, of: CKind, at: string) => {
        const ty = name === undefined ? undefined : of.fields[name]?.ty;
        if (ty?.t === "date" && !ty.time) return name!;
        throw new Problem(
          at,
          `This is the ${at.endsWith("from") ? "first" : "last"} day ${k.name} close, a date field of theirs with no time.`,
          Object.values(of.fields).flatMap((f) =>
            f.ty.t === "date" && !f.ty.time ? [f.name] : [],
          ),
        );
      };
      if (Object.keys(x.of).length === 0)
        lang.guard(() => {
          throw new Problem(`${place}.of`, "Name each kind it closes and the day or link on it.", [
            "of: { payments: paid_on }",
          ]);
        });
      for (const [name, field] of Object.entries(x.of))
        lang.guard(() => {
          const at = `${place}.of.${name}`;
          const of = kinds[name];
          if (!of || name === k.name)
            throw new Problem(
              at,
              of
                ? `${name} can't close themselves; \`locks: true\` does that.`
                : `There is no kind "${name}".`,
              near(name, Object.keys(kinds)),
            );
          lang.declared(k.name, name, at);
          const ty = of.fields[field]?.ty;
          const isLink = ty?.t === "link" && ty.to === k.name;
          if (!isLink && ty?.t !== "date")
            throw new Problem(
              at,
              `Name a day on ${name}, or its link to ${k.name}.`,
              Object.values(of.fields).flatMap((f) =>
                f.ty.t === "date" || (f.ty.t === "link" && f.ty.to === k.name) ? [f.name] : [],
              ),
            );
          if (of.rules.some((r) => r.name === CLOSED))
            throw new Problem(
              at,
              `A rule of ${name} is called "${CLOSED}", which is what this is called. Give that one another name.`,
            );
          const [from, to] = isLink
            ? []
            : [day(x.from, k, `${place}.from`), day(x.to, k, `${place}.to`)];
          const node = isLink
            ? lang.formula(`blank(${field}) or ${field}.stage != '${stage}'`, at, name)
            : noneOf(
                k.name,
                lang.test(
                  `stage = '${stage}' and ${from} <= this.${field} and this.${field} <= ${to}`,
                  at,
                  k.name,
                  name,
                ),
              );
          of.closings.push({
            by: k.name,
            stage,
            field,
            ...(isLink
              ? {}
              : { from: lang.formula(from!, at, k.name), to: lang.formula(to!, at, k.name) }),
            still: new Set(x.still?.[name]),
            rule: {
              name: CLOSED,
              say: x.say,
              kind: name,
              at: place.slice("kinds.".length),
              node,
              reads: [],
              ...(x.tell ? { tell: true } : {}),
            },
          });
        });
    }
}
/** That there is no such record, whatever links there are between the two kinds. */
const noneOf = (kind: string, where: Node): Node => ({
  op: "cmp",
  o: "=",
  day: false,
  a: { op: "agg", fn: "count", kind, where, ty: { t: "num" } },
  b: { op: "lit", v: 0, ty: { t: "num", zero: true } },
  ty: { t: "bool" },
});

type Held = {
  readonly kinds: Kinds;
  /** The kind that closes, and what it closes at this stage. */
  readonly by: string;
  readonly closed: ReadonlyMap<string, Closing>;
  /** Everything stored that the answer goes by, as `kind.field`. */
  readonly goesBy: Set<string>;
};
/**
 * What could still change this answer while its record is closed, or undefined when nothing can: it may
 * read that record, what it closed, and their parts. `outer` is the kind that `this.` means.
 */
function movedBy(h: Held, n: Node, kind: string, outer?: string): string | undefined {
  const k = h.kinds[kind]!;
  const go = (m: Node | undefined, on = kind, from = outer) => m && movedBy(h, m, on, from);
  switch (n.op) {
    case "today":
    case "now":
      return "what day it is";
    case "field":
      // A print is kept on a record that is shut, too.
      if (k.fields[n.name]?.d.print !== undefined) return `the print kept in ${kind}.${n.name}`;
      h.goesBy.add(`${kind}.${n.name}`);
      return undefined;
    case "fact":
      h.goesBy.add(`${kind}.${n.name}`);
      return undefined;
    case "stage":
      h.goesBy.add(`${kind}.stage`);
      return undefined;
    case "currency": {
      const [first, more] = n.cur.startsWith("@") ? n.cur.slice(1).split(".") : [];
      if (first) h.goesBy.add(`${kind}.${first}`);
      return more ? `the currency of ${first}` : undefined;
    }
    case "value":
      return go(k.values[n.name]!.node, kind, undefined);
    case "this":
      return outer === undefined ? undefined : go(n.x, outer, undefined);
    case "via": {
      h.goesBy.add(`${kind}.${n.link}`);
      const isUp = k.part?.field === n.link;
      const isCloser = h.closed.get(kind)?.field === n.link;
      return isUp || isCloser ? go(n.x, n.to) : `${n.to}.${print(n.x)}`;
    }
    case "agg": {
      const rows = h.kinds[n.kind]!;
      const isPart = !!n.link && rows.part?.field === n.link;
      if (!isPart && !isShut(h, n, kind)) return whichRows(h, n);
      for (const m of [n.item, n.on, n.where, n.by, n.alsoBy, n.each]) {
        const found = go(m, n.kind, kind);
        if (found) return found;
      }
      return go(n.from) ?? go(n.to);
    }
    default: {
      const outside = setOutside({ kinds: h.kinds }, n);
      if (outside && inside(n).length === 0) return outside;
      for (const m of inside(n)) {
        const found = go(m);
        if (found) return found;
      }
      return ["workdays", "add_workdays", "workhours", "add_workhours", "state_of"].includes(n.op)
        ? outside
        : undefined;
    }
  }
}
/** Whether every row this adds up is one the record closes. */
const isShut = (h: Held, n: Agg, kind: string): boolean => {
  const shut = h.closed.get(n.kind);
  if (!shut || kind !== h.by) return false;
  if (!shut.from) return n.link === shut.field;
  const isDay = n.on?.op === "field" && n.on.name === shut.field;
  return isDay && written(n.from) === written(shut.from) && written(n.to) === written(shut.to);
};
const whichRows = (h: Held, n: Agg): string => {
  const shut = h.closed.get(n.kind);
  if (!shut) return `${n.kind}, which it doesn't close`;
  return shut.from
    ? `${n.kind} outside the days it closes (write \`on ${shut.field} from ${print(shut.from)} to ${print(shut.to!)}\`)`
    : `${n.kind} it doesn't close`;
};

const readsAny = (kinds: Kinds, n: Node, of: ReadonlySet<string>): boolean => {
  let does = false;
  walk(n, (m) => {
    does ||=
      (m.op === "agg" && of.has(m.kind)) ||
      (m.op === "value" && readsAny(kinds, kinds[m.kind]!.values[m.name]!.node, of));
  });
  return does;
};
/** What a move writes on its own record. */
const writes = (k: CKind, move: string): ReadonlyArray<string> => {
  const m = k.d.moves![move]!;
  const fields = [
    ...takenBy(k, move),
    ...(m.clears ?? []),
    ...(k.sets[move] ?? []).map((one) => one.name),
    ...Object.values(k.fields).flatMap((f) =>
      f.d.type === "serial" && f.d.at === move ? [f.name] : [],
    ),
  ];
  const isStep = m.to === "previous" || m.from.some((stage) => stage !== m.to);
  return [
    ...fields,
    ...whoSet(k, fields),
    "changed_at",
    ...(isStep ? ["stage", "stage_since"] : []),
  ];
};
const heldAt = (kinds: Kinds, by: string, stage: string): Held => ({
  kinds,
  by,
  closed: new Map(
    Object.values(kinds).flatMap((k) =>
      k.closings.flatMap((one) =>
        one.by === by && one.stage === stage ? [[k.name, one] as const] : [],
      ),
    ),
  ),
  goesBy: new Set(),
});

/** What is wrong with each closing, once every name in it is known. Says which values it keeps, too. */
export function closesProblems(c: C): Problem[] {
  const out: Problem[] = [];
  for (const k of Object.values(c.kinds))
    for (const [stage, x] of closesOf(k)) {
      const place = placeOf(k.name, stage);
      const no = (at: string, say: string, fits: string[] = []) =>
        void out.push(new Problem(`${place}${at}`, say, fits));
      if (k.d.stages?.[stage]?.locks !== true)
        no("", `What closes others can't change itself. Add \`locks: true\` to ${stage}.`, [
          "locks: true",
        ]);
      const moves = Object.entries(k.d.moves ?? {});
      if (!moves.some(([, m]) => m.from.includes(stage) && m.to !== stage))
        no("", `Nothing opens one again. Add a move from ${stage}, and give it to who may.`, [
          `reopen: { from: [${stage}], to: ${k.stages.find((one) => one !== stage) ?? "open"} }`,
        ]);
      const h = heldAt(c.kinds, k.name, stage);
      const live = new Set(x.live);
      for (const name of live)
        if (!k.values[name])
          no(".live", `${k.name} has no value "${name}".`, near(name, Object.keys(k.values)));
      const kept: string[] = [];
      for (const { name, node } of Object.values(k.values)) {
        if (live.has(name) || !readsAny(c.kinds, node, new Set(h.closed.keys()))) continue;
        kept.push(name);
        const by = movedBy(h, node, k.name);
        if (by)
          out.push(
            new Problem(
              `kinds.${k.name}.values.${name}`,
              `Closing ${k.name} has to keep this as it was, but it can still change: it goes by ${by}. Read only what is kept on the records it closes (a \`start\` or a move's \`sets\` keeps a rate as it was then), or name it in \`live\` under ${stage}'s \`closes\`.`,
              [`live: [${name}]`],
            ),
          );
      }
      k.kept[stage] = kept;
      for (const day of [x.from, x.to]) if (day) h.goesBy.add(`${k.name}.${day}`);
      for (const [move, m] of moves)
        if (m.from.includes(stage) && m.to === stage) {
          const hit = writes(k, move).find((name) => h.goesBy.has(`${k.name}.${name}`));
          if (hit)
            out.push(
              new Problem(
                `kinds.${k.name}.moves.${move}`,
                `This leaves it at ${stage} and changes ${hit}, which what it closed goes by. Open it again first.`,
              ),
            );
        }
      for (const [name, some] of Object.entries(x.still ?? {})) {
        const of = c.kinds[name];
        const shut = h.closed.get(name);
        if (!of || !shut) {
          no(`.still.${name}`, `It doesn't close "${name}".`, [...h.closed.keys()]);
          continue;
        }
        for (const move of some) {
          if (!of.d.moves?.[move]) {
            no(
              `.still.${name}`,
              `${name} has no move "${move}".`,
              near(move, Object.keys(of.d.moves ?? {})),
            );
            continue;
          }
          const hit = writes(of, move).find(
            (one) => one === shut.field || h.goesBy.has(`${name}.${one}`),
          );
          if (hit)
            no(
              `.still.${name}`,
              `"${move}" changes ${hit}, which what is closed goes by, so it can't still happen.`,
            );
        }
      }
    }
  return out;
}

/** The figures by day that a closing leaves free to change, each with what they go by. */
export const looseFigures = (c: C): ReadonlyArray<{ figure: string; by: string; from: string }> =>
  Object.values(c.kinds).flatMap((k) =>
    closesOf(k).flatMap(([stage]) => {
      const h = heldAt(c.kinds, k.name, stage);
      return Object.entries(c.figures).flatMap(([figure, { node }]) => {
        const found: string[] = [];
        walk(node, (n) => {
          const shut = n.op === "agg" ? h.closed.get(n.kind) : undefined;
          if (n.op !== "agg" || !shut?.from || n.on?.op !== "field" || n.on.name !== shut.field)
            return;
          for (const m of [n.item, n.where]) {
            const by = m && movedBy(h, m, n.kind);
            if (by) found.push(by);
          }
        });
        return found[0] ? [{ figure, by: k.name, from: found[0] }] : [];
      });
    }),
  );
/** Moves of closed records that would leave every kept value as it was, and that nobody said may happen. */
export const stoppedMoves = (c: C) =>
  Object.values(c.kinds).flatMap((k) =>
    closesOf(k).flatMap(([stage]) => {
      const h = heldAt(c.kinds, k.name, stage);
      for (const name of k.kept[stage] ?? []) movedBy(h, k.values[name]!.node, k.name);
      return [...h.closed].flatMap(([name, shut]) => {
        const of = c.kinds[name]!;
        const moves = Object.keys(of.d.moves ?? {}).filter(
          (move) =>
            !shut.still.has(move) &&
            !writes(of, move).some((one) => one === shut.field || h.goesBy.has(`${name}.${one}`)),
        );
        return moves.length ? [{ by: k.name, stage, kind: name, moves }] : [];
      });
    }),
  );
