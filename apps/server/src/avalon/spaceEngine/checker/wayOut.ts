// wayOut.ts: every unfinished record needs a way to a finished step that nothing in the company can block.
// It is looked for in the rules themselves, for any company at all, so no company has to be built to find it.
import { linkedKind } from "../world.ts";
import {
  takenAgain,
  takenBy,
  whoSet,
  type C,
  type CKind,
  type Field,
  type Node,
  type T,
} from "../lang.ts";
import { isKept as goesOn } from "../engine.ts";
import { withFilled } from "./always.ts";
import {
  Company,
  count,
  footOf,
  isKept,
  isNum,
  isSym,
  keyOf,
  meets,
  TOO_MUCH,
  word,
  type Given,
  type Law,
  type Num,
  type Val,
  type Write,
} from "./company.ts";
import { plus, times, UNIT, type Lin } from "./linear.ts";

/** What someone fills in: "'word", "#3", "@r", "@r.client", "today", "me", "new", "blank", "solve" or "far". */
type Fill = string | Solved;
/** An amount found for "solve", in terms of what `from` knows. */
type Solved = { readonly lin: Lin; readonly from: Company };
type Act = {
  /** "each" changes every record that names "r" in the field `by`. */
  readonly do: "edit" | "each" | "move" | "add" | "wait";
  /** "r" is the record to finish; any other name is one added on the way. */
  readonly of: string;
  readonly kind: string;
  readonly by?: string;
  readonly fills: Readonly<Record<string, Fill>>;
};
type Plan = ReadonlyArray<Act>;
type Reason = {
  /** The act that was refused, or the plan's length when all went well and it still isn't finished. */
  readonly at: number;
  readonly say: string;
  readonly foot?: ReadonlySet<string>;
  readonly needs?: { readonly of: string; readonly field: string };
  readonly rank: number;
};
/** Where a plan that works is refused all the same: a company like this. */
type Except = { readonly no: Reason; readonly p: Company };
/** How a plan went, with the amounts found for it. */
type Outcome = {
  readonly plan: Plan;
  readonly no?: Reason;
  readonly except: ReadonlyArray<Except>;
};
export type Trap = {
  readonly law: "finish" | "forward";
  readonly at: string;
  readonly why: string;
};
export type WaysOut = {
  /** Steps with no way to finish that works whatever the other records say. */
  readonly traps: ReadonlyArray<Trap>;
  /** Steps it ran out of time for, or that may have to wait for another record to move on. They don't pass. */
  readonly unknown: ReadonlyArray<Trap>;
  readonly tried: number;
};
/** Why each move to an end can be refused, and whether there may be a way out all the same. */
type Failed = { readonly by: ReadonlyMap<string, string>; readonly isCut: boolean };

const MOST_PLANS = 200;
const MOST_ACTS = 5;
const MOST_PATHS = 12;
const MOST_IDLE = 1;
/** Most ways out are plain, so every step is asked about briefly before any is asked about at length. */
const FUEL = [3_000, 120_000] as const;
/** For the whole call: some ten seconds of work. What is still open then comes back as unknown. */
const MOST_WORK = 600_000;
const NONE: ReadonlySet<string> = new Set();

export function waysOut(now: C, live?: C): WaysOut {
  // What a move asked for is still there at a step that locks it.
  const c = withFilled(now, false);
  const before = live && withFilled(live, false);
  const spent = { tried: 0 };
  const work = { left: MOST_WORK };
  /** Kinds that something was kept from because it would undo what was agreed. */
  const limited = new Set<string>();
  const known: Given["known"] = new Map();
  let fuel: number = FUEL[0];
  const given = (settled: ReadonlySet<string>): Given => ({
    c,
    before,
    settled,
    known,
    fuel: { left: fuel },
    work,
  });
  const ends = new Map<string, boolean>();
  const canEnd = (kind: string, stage: string) => {
    const key = `${kind}.${stage}`;
    let had = ends.get(key);
    if (had === undefined) {
      const p = at(kind, stage, NONE);
      had = p.every((q) => q.isDone("r", 0)).some(({ r }) => r);
      ends.set(key, had);
    }
    return had;
  };
  const at = (kind: string, stage: string, settled: ReadonlySet<string>) => {
    const p = new Company(given(settled));
    p.records.set("r", kind);
    if (stage) p.pin("r", stage);
    return p;
  };

  const locks = (k: CKind, stage: string) => !!k.d.stages?.[stage]?.locks;
  const isLocked = (p: Company, id: string, v: number): boolean => {
    const k = c.kinds[p.records.get(p.rep(id))!]!;
    const shut = k.stages.filter((stage) => locks(k, stage));
    const stage = shut.length ? p.read(id, "stage", v) : null;
    if (isSym(stage) && p.isOneOf(stage, shut)) return true;
    const up = k.part && p.read(id, k.part.field, v);
    return !!up && isSym(up) && isLocked(p, p.rep(up.sym), v);
  };
  const isAmount = (f: Field) => f.ty.t === "num" || f.ty.t === "money";
  const isOpen = (f: Field) => f.d.type !== "serial" && !f.d.auto;
  /** An amount or a day that was agreed: nobody should have to write over it to finish. */
  const isAgreed = (f: Field) =>
    ["num", "money", "date"].includes(f.ty.t) && !!f.d.need && f.d.start === undefined;

  /** Tries plans for one kind of record at one step, in every company there can be. */
  function prover(
    k: CKind,
    stage: string,
    settled: ReadonlySet<string>,
    good: ReadonlySet<string>,
    isOnward: boolean,
    mayComeAgain: boolean,
  ) {
    let won: Plan[] = [];
    let reasons = new Map<string, Reason>();
    let isShort = false;
    const slotKind = (plan: Plan, of: string) =>
      of === "r" ? k.name : plan.find((a) => a.do === "add" && a.of === of)!.kind;

    /** What refuses the plan in any company. What refuses it only in some goes to `except`. */
    function attempt(p: Company, plan: Plan, except?: Except[]): Reason | undefined {
      spent.tried++;
      p.writes = [];
      const ids = new Map([["r", "r"]]);
      let rank = 0;
      let i = 0;
      const must = (
        holds: (q: Company) => boolean | ReadonlyArray<Law>,
        why: Omit<Reason, "at" | "rank"> & { readonly node?: Node; readonly of?: string },
      ): Reason | undefined => {
        rank += 100;
        const ways = p.every(holds);
        if (!except) return undefined;
        const bad = ways.filter(
          ({ p: q, r }) => r !== true && !q.isRuledOut(r === false ? [] : (r as Law[])),
        );
        if (!bad.length) return undefined;
        const { node, of, ...rest } = why;
        const no = node && refusedBy(bad[0]!.p.copy(), node, of!, p.writes.length);
        const reason: Reason = {
          ...rest,
          at: i,
          rank: rank + (no?.met ?? 0),
          ...(no ? { foot: footOf(c, no.node, no.kind).all } : {}),
        };
        const fine = ways.filter(({ p: q, r }) => r === true && !q.isRuledOut([], true));
        if (!fine.length) return reason;
        const other = Company.common(bad.map((way) => way.p));
        const { writes } = p;
        const refuses = (q: Company) => {
          const had = q.writes;
          q.writes = writes;
          const is = holds(q) !== true;
          q.writes = had;
          return is;
        };
        other.doubts = [...other.doubts, { key: `refused ${p.nextWrite()}`, holds: refuses }];
        except.push({ no: reason, p: other });
        // From here on it is about the others.
        p.take(Company.common(fine.map((way) => way.p)));
        return undefined;
      };
      const push = (w: Omit<Write, "id">) => {
        p.writes = [...p.writes, { ...w, id: p.nextWrite() }];
      };
      /** The app fills these in one after another, each seeing the ones before. */
      const fillIn = (more: ReadonlyArray<readonly [string, Val]>) => {
        const w = p.writes.at(-1)!;
        const touch = new Set([...w.touch, ...more.map(([name]) => `${w.kind}.${name}`)]);
        const set = new Map([...w.set, ...more]);
        p.writes = [...p.writes.slice(0, -1), { ...w, id: p.nextWrite(), set, touch }];
      };
      /** Whoever does this is written beside what it changes, unless it says the same again. */
      const signed = (kind: CKind, names: Iterable<string>) => {
        const who = whoSet(kind, names);
        if (who.length) fillIn(who.map((name) => [name, p.anything(kind.fields[name]!.ty, false)]));
      };
      const worked = (node: Node, f: Field, id: string): Val => {
        const w = p.writes.at(-1)!;
        const isMoving = meets(footOf(c, node, w.kind).far, w.touch);
        return isMoving ? p.anything(f.ty, !f.d.signed) : p.ev(node, id, p.writes.length);
      };
      const valueOf = (fill: Fill, f: Field | undefined, hole: string): Val | undefined => {
        if (typeof fill !== "string") {
          p.meet(fill.lin, fill.from);
          return { lin: fill.lin };
        }
        const v = p.writes.length;
        if (fill === "blank") return null;
        if (fill === "today") return { lin: (p.ev(TODAY, "", v) as Num).lin };
        if (fill === "far") return { lin: { c: 0, t: new Map([["far", UNIT]]) } };
        if (fill === "me") return { sym: "me" };
        if (fill === "new") return p.something();
        if (fill === "solve")
          return { lin: p.amount(hole, placesOf(f?.ty), !!f && f.ty.t !== "date" && !f.d.signed) };
        if (fill.startsWith("'")) return word(fill.slice(1));
        if (fill.startsWith("#")) return count(Number(fill.slice(1)));
        const [of, link] = fill.slice(1).split(".") as [string, string | undefined];
        if (!link) return { sym: ids.get(of)! };
        const to = p.read(ids.get(of)!, link, v);
        return to === null ? undefined : to;
      };
      /** Whatever is needed is there, and every rule the write could upset still holds. */
      const saved = (v0: number): Reason | undefined => {
        const v = p.writes.length;
        const fresh = p.writes.slice(v0);
        const touch = new Set(fresh.flatMap((w) => [...w.touch]));
        const written = new Set(fresh.flatMap((w) => (w.each ? [] : [w.obj])));
        const isEach = (kind: string) => fresh.some((w) => w.each && w.kind === kind);
        for (const w of fresh.filter((one) => !one.each))
          for (const f of Object.values(c.kinds[w.kind]?.fields ?? {})) {
            if (!f.d.need && !f.d.need_at) continue;
            const isWritten = p.writes.some((one) => one.obj === w.obj && one.set.has(f.name));
            if (!isWritten && isKept(p.given, w.kind, f.name)) continue;
            const no = must(
              (q) => {
                const step = q.read(w.obj, "stage", v);
                const isAsked =
                  !!f.d.need || (isSym(step) && q.isOneOf(step, f.d.need_at as string[]));
                return !isAsked || q.read(w.obj, f.name, v) !== null;
              },
              { say: `it needs ${said(f.name)}`, needs: { of: w.obj, field: f.name } },
            );
            if (no) return no;
          }
        const born = p.writes.filter((w) => w.born);
        for (const other of Object.values(c.kinds)) {
          const isPosted = !!other.d.posted;
          if (isPosted && !fresh.some((w) => w.kind === other.name)) continue;
          const here = [
            ...(other === k ? ["r"] : []),
            ...born.flatMap((w) => (w.kind === other.name ? [w.obj] : [])),
          ];
          const stranger = (q: Company) => {
            const x = q.record(other.name);
            if (other === k) q.assume(!q.isRecord(x, "r"));
            return x;
          };
          for (const r of other.rules) {
            const foot = footOf(c, r.node, other.name);
            const why = { say: `“${r.say}”`, foot: foot.all };
            const asked = (of: string) => ({ ...why, node: r.node, of });
            for (const id of here) {
              const isNow = fresh.some((w) => w.born && w.obj === id);
              const isOwn = written.has(id) || isEach(other.name);
              if (!isNow && !meets(touch, isOwn ? foot.all : foot.far)) continue;
              const no = must((q) => q.ev(r.node, id, v) === true, asked(id));
              if (no) return no;
            }
            if (!meets(touch, isEach(other.name) ? foot.all : foot.far)) continue;
            const no = must((q) => {
              const x = stranger(q);
              if (q.ev(r.node, x, v) === true) return true;
              if (isPosted || !v0) return false;
              const holds = (z: Company) => z.ev(r.node, x, v0) === true;
              return [{ key: `${x} ${r.name} until then`, holds }];
            }, why);
            if (no) return no;
          }
          for (const pair of pairsOf(other)) {
            const foot = pairFoot(c, other, pair);
            if (!meets(touch, foot.all)) continue;
            const clash = (q: Company, a: string, b: string, at: number) =>
              pair.by.every((f) => isEqual(q, q.read(a, f, at), q.read(b, f, at))) &&
              [a, b].every((x) => !pair.where || q.ev(pair.where, x, at) === true) &&
              (!pair.from || doOverlap(q, pair.from, pair.to!, a, b, at));
            const isFine = (q: Company, a: string, b: string) => {
              if (!clash(q, a, b, v)) return true;
              const isNew = fresh.some((w) => w.born && (w.obj === a || w.obj === b));
              return !isNew && clash(q, a, b, v0);
            };
            const isFar = isEach(other.name) || meets(touch, foot.far);
            const why = { say: `“${pair.say}”`, foot: foot.all };
            for (const [n, a] of here.entries()) {
              if (!isFar && !written.has(a)) continue;
              const no =
                must((q) => {
                  const b = stranger(q);
                  if (isFine(q, a, b)) return true;
                  // No two that were there before were alike.
                  if (other === k && !before && !isPosted) q.assume(!clash(q, "r", b, 0));
                  return false;
                }, why) ??
                here
                  .slice(0, n)
                  .reduce<Reason | undefined>(
                    (had, b) => had ?? must((q) => isFine(q, a, b), why),
                    undefined,
                  );
              if (no) return no;
            }
            const no = isFar
              ? must((q) => {
                  const [a, b] = [stranger(q), stranger(q)];
                  q.assume(!q.isRecord(a, b));
                  return isFine(q, a, b);
                }, why)
              : undefined;
            if (no) return no;
          }
        }
        return undefined;
      };
      const unlocked = (id: string) =>
        must((q) => !isLocked(q, id, q.writes.length), { say: "it is locked then" });
      const onlyIf = (kind: CKind, step: string, id: string) => {
        const v = p.writes.length;
        for (const r of kind.only[step] ?? []) {
          const foot = footOf(c, r.node, kind.name).all;
          const why = { say: `“${r.say}”`, foot, node: r.node, of: id };
          const no = must((q) => q.ev(r.node, id, v) === true, why);
          if (no) return no;
        }
        return undefined;
      };
      const nexts = new Set<number>();
      const isPast = { say: "the past would have to be rewritten" };
      const add = (
        kind: CKind,
        of: string,
        given: ReadonlyMap<string, Val>,
        isByApp = false,
      ): Reason | undefined => {
        const id = p.newborn(kind.name);
        ids.set(of, id);
        const set = new Map<string, Val>(Object.keys(kind.fields).map((name) => [name, null]));
        for (const [name, val] of given) set.set(name, val);
        if (kind.stages.length) set.set("stage", word(kind.stages[0]!));
        const facts = ["#", "added_by", "added_at", "changed_at", "stage_since"];
        push({
          obj: id,
          kind: kind.name,
          born: true,
          set,
          touch: new Set([...set.keys(), ...facts].map((name) => `${kind.name}.${name}`)),
        });
        for (const f of Object.values(kind.fields)) {
          if (f.d.type === "serial" && !f.d.at) fillIn([[f.name, p.something()]]);
          if (f.start && !given.has(f.name)) fillIn([[f.name, worked(f.start, f, id)]]);
        }
        signed(kind, given.keys());
        const up = kind.part && p.read(id, kind.part.field, p.writes.length);
        const held = up && isSym(up) ? unlocked(p.rep(up.sym)) : undefined;
        if (held) return held;
        for (const f of isOnward && !isByApp ? Object.values(kind.fields) : []) {
          const val = given.get(f.name);
          if (f.ty.t !== "date" || !val || !isNum(val)) continue;
          const v = p.writes.length;
          limited.add(k.name);
          const no = must((q) => q.isLeast(plus(val.lin, (q.ev(TODAY, "", v) as Num).lin, -1)), {
            ...isPast,
            foot: new Set([`${kind.name}.${f.name}`]),
          });
          if (no) return no;
        }
        return onlyIf(kind, "add", id);
      };

      for (; i < plan.length; i++) {
        const act = plan[i]!;
        const v0 = p.writes.length;
        rank = 0;
        if (act.do === "wait") {
          const day = valueOf(act.fills.today!, undefined, `hole ${i} today`) as Num;
          const no = must((q) => q.isLeast(plus(day.lin, (q.ev(TODAY, "", v0) as Num).lin, -1)), {
            say: "that day is over",
          });
          if (no) return no;
          push({ obj: "", kind: "", set: new Map([["today", day]]), touch: new Set([".today"]) });
          continue;
        }
        const kind = c.kinds[act.kind]!;
        const given = new Map<string, Val>();
        for (const [name, fill] of Object.entries(act.fills)) {
          const val = valueOf(fill, kind.fields[name], `hole ${i} ${name}`);
          if (val === undefined) return { at: i, rank: 0, say: `there is no ${said(name)} for it` };
          given.set(name, val);
          if (typeof fill === "string" || kind.fields[name]!.d.signed || val === null) continue;
          if (kind.fields[name]!.ty.t === "date") continue;
          const no = must((q) => q.isLeast(fill.lin), { say: "it would be less than nothing" });
          if (no) return no;
        }
        if (act.do === "add") {
          // What it brings may finish the record it is about, and so bring the next of that.
          const no = add(kind, act.of, given) ?? comesAgain(k, "r", v0) ?? saved(v0);
          if (no) return no;
          continue;
        }
        const id = ids.get(act.of)!;
        const touched = (names: Iterable<string>) =>
          new Set([...names].map((name) => `${kind.name}.${name}`));
        const again = (changed: Iterable<string>, own: ReadonlyArray<string> = []) => {
          for (const { name, node, isStart } of takenAgain(kind, changed))
            if (!own.includes(name)) {
              const f = kind.fields[name]!;
              fillIn([[name, isStart ? worked(node, f, id) : p.anything(f.ty, !f.d.signed)]]);
            }
        };
        if (act.do === "edit") {
          const agreed = Object.keys(act.fills).filter((name) => isAgreed(kind.fields[name]!));
          if (isOnward && agreed.length) {
            limited.add(k.name);
            const no = must((q) => agreed.every((name) => q.read(id, name, v0) === null), isPast);
            if (no) return no;
          }
          const no = unlocked(id);
          if (no) return no;
          push({
            obj: id,
            kind: kind.name,
            set: given,
            touch: touched([...given.keys(), "changed_at"]),
          });
          again(given.keys());
          signed(kind, given.keys());
          const wrong = comesAgain(kind, id, v0) ?? saved(v0);
          if (wrong) return wrong;
          continue;
        }
        if (act.do === "each") {
          const by = act.by!;
          const no = must(
            (q) => {
              const part = q.record(kind.name);
              const up = q.read(part, by, v0);
              q.assume(isSym(up) && q.isRecord(up.sym, id));
              return !isLocked(q, part, v0);
            },
            { say: "it is locked then" },
          );
          if (no) return no;
          // They are written one by one, so it has to be right with any of them done and the others not.
          for (const isAll of [false, true]) {
            const v = p.writes.length;
            const touch = touched([...given.keys(), "changed_at"]);
            push({ obj: id, kind: kind.name, each: { by, isAll }, set: given, touch });
            signed(kind, given.keys());
            const wrong = saved(v);
            if (wrong) return wrong;
          }
          continue;
        }
        const move = kind.d.moves![act.by!]!;
        const set = new Map<string, Val>([["stage", word(move.to)], ...given]);
        const facts = ["changed_at", "stage_since"];
        const clears = move.clears ?? [];
        push({
          obj: id,
          kind: kind.name,
          set,
          touch: touched([...set.keys(), ...clears, ...facts]),
        });
        const refused = onlyIf(kind, act.by!, id);
        if (refused) return refused;
        for (const { name, node } of kind.sets[act.by!] ?? [])
          fillIn([[name, worked(node, kind.fields[name]!, id)]]);
        again(
          given.keys(),
          (kind.sets[act.by!] ?? []).map((one) => one.name),
        );
        fillIn(clears.map((name) => [name, null]));
        for (const f of Object.values(kind.fields))
          if (f.d.type === "serial" && f.d.at === act.by) fillIn([[f.name, p.something()]]);
        signed(kind, [
          ...given.keys(),
          ...clears,
          ...(kind.sets[act.by!] ?? []).map((x) => x.name),
        ]);
        const v = p.writes.length;
        for (const name of move.asks ?? []) {
          const why = { say: `it needs ${said(name)}`, needs: { of: act.of, field: name } };
          const no = must((q) => q.read(id, name, v) !== null, why);
          if (no) return no;
        }
        const making = makes(kind, act, id);
        if (making) return making;
        const wrong = comesAgain(kind, id, v0) ?? saved(v0);
        if (wrong) return wrong;
      }
      /** A move that makes another record is refused when that one would be. */
      function makes(kind: CKind, act: Act, id: string): Reason | undefined {
        const mk = kind.makes[act.by!];
        if (!mk) return undefined;
        const v = p.writes.length;
        if (mk.parts) return { at: i, rank, say: `it makes ${said(mk.kind)} with parts` };
        const target = c.kinds[mk.kind]!;
        if (mk.once && mk.link && !mk.each) {
          const no = must(
            (q) => {
              const to = q.read(q.record(mk.kind), mk.link!, v);
              return !isSym(to) || !q.isRecord(to.sym, id);
            },
            { say: `it may have made ${said(mk.kind)} before` },
          );
          if (no) return no;
        }
        const from = (row: string, own: ReadonlyArray<readonly [string, Val]>, n: number) => {
          const given = new Map<string, Val>(own);
          for (const { name, node } of mk.with) {
            const val = p.ev(node, row, v, row === id ? "" : id);
            if (val !== null) given.set(name, val);
          }
          if (mk.link) given.set(mk.link, { sym: id });
          return add(target, `made ${i} ${n}`, given);
        };
        if (!mk.each) return from(id, [], 0);
        // Any two of them, or as many as there are: what is so of these is so of all.
        const { field, kind: of, where } = mk.each;
        const rows = [p.record(of), p.record(of)] as const;
        p.assume(!p.isRecord(rows[0], rows[1]));
        for (const [n, row] of rows.entries()) {
          if (where && p.ev(where, row, v, id) !== true) continue;
          const no = from(row, [[field, { sym: row }]], n);
          if (no) return no;
        }
        return undefined;
      }
      /** The next one in a row of them. It begins as this one did, and has a way out of its own. */
      function comesAgain(kind: CKind, id: string, v0: number): Reason | undefined {
        const { every, on, when } = kind.repeat ?? {};
        if (!every || !on || !when || kind.repeat?.roll) return undefined;
        const reads = footOf(c, when, kind.name).all;
        if (!p.writes.slice(v0).some((write) => meets(reads, write.touch))) return undefined;
        const v = p.writes.length;
        if (p.ev(when, id, v) !== true || p.ev(when, id, v0) === true) return undefined;
        const day = p.read(id, on, v);
        if (day === null || !isNum(day) || p.read(id, every, v) === null) return undefined;
        // It may have come already, and a number of days may be one that never comes.
        if (p.truth(`${p.rep(id)} came again`)) return undefined;
        if (!mayComeAgain) {
          const foot = new Set([...footOf(c, when, kind.name).all, `${kind.name}.${every}`]);
          return must(() => false, { say: "the next one is made then", foot });
        }
        const next = { ...day, lin: p.amount(`next@${p.nextWrite()}`, 0, false) };
        p.learn(plus(plus(next.lin, day.lin, -1), count(1).lin, -1));
        const kept = Object.values(kind.fields).filter((f) => goesOn(kind, f));
        const given = new Map<string, Val>(kept.map((f) => [f.name, p.read(id, f.name, v)]));
        nexts.add(p.writes.length);
        return add(kind, `next ${i}`, given.set(on, next), true);
      }
      const v = p.writes.length;
      rank = 0;
      for (const [n, w] of p.writes.entries())
        if (w.born && !nexts.has(n) && (settled.has(w.kind) || w.kind === k.name)) {
          const other = c.kinds[w.kind]!;
          if (!other.done) continue;
          const foot = footOf(c, other.done, w.kind).all;
          const no = must((q) => q.isDone(w.obj, v), {
            say: `a new ${said(w.kind)} is open`,
            foot,
          });
          if (no) return no;
        }
      if (good.has(stageBefore(plan, plan.length))) return undefined;
      return must((q) => q.isDone("r", v), {
        say: "it still isn't finished",
        node: k.done!,
        of: "r",
      });
    }

    const stageBefore = (plan: Plan, at: number, of = "r"): string => {
      let now = of === "r" ? stage : (c.kinds[slotKind(plan, of)]!.stages[0] ?? "");
      for (const act of plan.slice(0, at))
        if (act.do === "move" && act.of === of)
          now = c.kinds[slotKind(plan, of)]!.d.moves![act.by!]!.to;
      return now;
    };
    const isMoveFrom = (kind: CKind, by: string, from: string) => {
      const move = kind.d.moves![by]!;
      if (!move.from.includes(from) || move.to === "previous") return false;
      if (!isOnward || !kind.done || !canEnd(kind.name, from) || canEnd(kind.name, move.to))
        return true;
      limited.add(k.name);
      return false;
    };
    const isInOrder = (plan: Plan) =>
      plan.every(
        (act, i) =>
          act.do !== "move" ||
          isMoveFrom(c.kinds[act.kind]!, act.by!, stageBefore(plan, i, act.of)),
      );

    /** What could go in a field, the likeliest first. */
    const answers = (f: Field, kind: CKind, plan: Plan = []): string[] => {
      const none = f.d.need ? [] : ["blank"];
      switch (f.ty.t) {
        case "choice":
          return [...f.ty.of.map((v) => `'${v}`), ...none];
        case "num":
        case "money":
          return ["solve", ...none];
        case "date":
          return ["today", "solve", ...none];
        case "person":
          return ["me", "new", ...none];
        case "link": {
          const { to } = f.ty;
          const alike = Object.values(k.fields).flatMap((own) =>
            own.ty.t === "link" && own.ty.to === to ? [`@r.${own.name}`] : [],
          );
          const isOwn = kind === k;
          const added = plan.flatMap((a) => (a.do === "add" && a.kind === to ? [`@${a.of}`] : []));
          return [...(to === k.name ? ["@r"] : []), ...added, ...(isOwn ? [] : alike), ...none];
        }
        default:
          return ["new", ...none];
      }
    };
    /** Ways to add one of these so that what it changes is among `foot`, and what may be done with it next. */
    const additions = (
      kind: CKind,
      foot: ReadonlySet<string>,
      of: string,
      plan: Plan,
      depth = 0,
    ): Act[][] => {
      const before: Act[] = [];
      const fills: Record<string, Fill> = {};
      const splits: Array<readonly [string, string[]]> = [];
      const open = Object.values(kind.fields).filter(isOpen);
      const isRead = (f: Field) => foot.has(`${kind.name}.${f.name}`);
      const amounts = open.filter((f) => isAmount(f) && isRead(f));
      const hole = amounts.findLast((f) => f.d.need) ?? amounts.at(-1);
      for (const f of open) {
        const ways = answers(f, kind, [...plan, ...before]);
        if (f.ty.t === "link" && f.d.need && f.start === undefined && !ways.length && depth < 2) {
          const to = `${of}_${before.length}`;
          const [first] = additions(linkedKind(c, f.ty.to), NONE, to, plan, depth + 1);
          if (first) ways.push(`@${to}`);
          before.push(...(first ?? []));
        }
        const isLinked = f.ty.t === "link" && ways[0]?.startsWith("@");
        if (isRead(f) && f.ty.t === "choice") splits.push([f.name, f.ty.of.map((v) => `'${v}`)]);
        if (isAmount(f)) {
          if (f === hole) fills[f.name] = "solve";
          else if (f.d.need && f.start === undefined) fills[f.name] = "#1";
          continue;
        }
        if (f.start !== undefined && !isRead(f)) continue;
        if (!f.d.need && !isRead(f)) continue;
        if (f.d.need && !ways.length) return [];
        if (f.ty.t === "link" && !isLinked && !f.d.need) continue;
        if (f.start === undefined) fills[f.name] = ways[0]!;
      }
      const act: Act = { do: "add", of, kind: kind.name, fills };
      const kinds = splits.reduce<Act[]>(
        (all, [name, ways]) =>
          all.length * ways.length > 12
            ? all
            : all.flatMap((one) =>
                ways.map((v) => ({ ...one, fills: { ...one.fills, [name]: v } })),
              ),
        [act],
      );
      const first = kind.stages[0] ?? "";
      const next = foot.has(`${kind.name}.stage`)
        ? Object.keys(kind.d.moves ?? {}).filter((by) => isMoveFrom(kind, by, first))
        : [];
      return kinds.flatMap((one) => [
        [...before, one],
        ...next.map((by): Act[] => [...before, one, asking(kind, by, of)]),
      ]);
    };
    /** Words a move asks for are written anew. Anything else it asks for stays as it is, if it is there. */
    const asking = (kind: CKind, by: string, of: string): Act => {
      const words = (kind.d.moves![by]!.asks ?? []).filter((f) => kind.fields[f]!.ty.t === "text");
      const fills = Object.fromEntries(words.map((f) => [f, "new"]));
      return { do: "move", of, kind: kind.name, by, fills };
    };
    /** The same plan with one thing done differently, or one thing done first. */
    function repairs(plan: Plan, { at, foot: read, needs }: Reason): Plan[] {
      const out: Plan[] = [];
      const here = stageBefore(plan, at);
      const change = (i: number, name: string, fill: Fill) => {
        const act = { ...plan[i]!, fills: { ...plan[i]!.fills, [name]: fill } };
        out.push([...plan.slice(0, i), act, ...unsolved(plan.slice(i + 1))]);
      };
      const first = (...acts: Act[]) =>
        out.push([...plan.slice(0, at), ...acts, ...unsolved(plan.slice(at))]);
      // It is written over as late as it can be, while no step it has reached locks it.
      let open = at;
      while (open > 0 && locks(k, stageBefore(plan, open))) open--;
      const canEdit = !locks(k, stageBefore(plan, open));
      const edit = (name: string, fill: Fill) => {
        const had = plan[open - 1];
        const act: Act = { do: "edit", of: "r", kind: k.name, fills: { [name]: fill } };
        if (had?.do !== "edit")
          out.push([...plan.slice(0, open), act, ...unsolved(plan.slice(open))]);
        else if (!(name in had.fills)) change(open - 1, name, fill);
      };
      const [act, field] = [plan[at], needs?.field];
      const worked = act?.by && c.kinds[act.kind]!.sets[act.by]?.find(({ name }) => name === field);
      const foot = worked ? footOf(c, worked.node, act.kind).all : read;
      if (act && needs && !worked) {
        const kind = c.kinds[act.kind]!;
        const f = kind.fields[needs.field]!;
        const isHere = act.do === "add" || takenBy(kind, act.by ?? "").includes(f.name);
        const isEdited = act.do === "edit";
        for (const fill of answers(f, kind, plan.slice(0, at)).filter((x) => x !== "blank"))
          if (isHere || isEdited) change(at, f.name, fill);
          else if (act.of === "r" && isOpen(f) && !f.d.part && canEdit) edit(f.name, fill);
        if (f.ty.t === "link" && isHere && act.do === "move") {
          const of = `n${plan.length}`;
          const asked = { ...act, fills: { ...act.fills, [f.name]: `@${of}` } };
          for (const acts of additions(linkedKind(c, f.ty.to), NONE, of, plan.slice(0, at)))
            out.push([...plan.slice(0, at), ...acts, asked, ...unsolved(plan.slice(at + 1))]);
        }
        return out;
      }
      if (!foot) return out;
      for (const [i, act] of plan.slice(0, at + 1).entries()) {
        if (act.do === "wait") continue;
        const kind = c.kinds[act.kind]!;
        const names = act.do === "move" ? takenBy(kind, act.by!) : Object.keys(kind.fields);
        for (const name of names) {
          const f = kind.fields[name]!;
          // A move may ask for what only the app fills in otherwise.
          if (!foot.has(`${kind.name}.${name}`) || f.d.part) continue;
          if (act.do !== "move" && !isOpen(f)) continue;
          if (act.do === "edit" && !(name in act.fills)) continue;
          if (act.do === "each") continue;
          for (const fill of answers(f, kind, plan.slice(0, i)))
            if (act.fills[name] !== fill) change(i, name, fill);
        }
      }
      if (plan.length >= MOST_ACTS) return out;
      if (canEdit)
        for (const f of Object.values(k.fields)) {
          if (!isOpen(f) || f.d.part || !foot.has(`${k.name}.${f.name}`)) continue;
          for (const fill of answers(f, k)) edit(f.name, fill);
          if (f.ty.t !== "link" || plan.some((a) => f.name in a.fills)) continue;
          const of = `n${plan.length}`;
          for (const acts of additions(linkedKind(c, f.ty.to), foot, of, plan.slice(0, open)))
            out.push([
              ...plan.slice(0, open),
              ...acts,
              { do: "edit", of: "r", kind: k.name, fills: { [f.name]: `@${of}` } },
              ...unsolved(plan.slice(open)),
            ]);
        }
      for (const kind of Object.values(c.kinds)) {
        if (kind === k || kind.d.posted || kind.repeat || !foot.has(`${kind.name}.*`)) continue;
        const isPart = kind.part?.to === k.name;
        if ((isPart && !canEdit) || plan.some((a) => a.do === "each" && a.kind === kind.name))
          continue;
        const to = isPart ? open : at;
        const isTo = (f: Field) => f.ty.t === "link" && f.ty.to === k.name;
        for (const by of Object.values(kind.fields).filter(isTo))
          for (const f of Object.values(kind.fields)) {
            const name = `${kind.name}.${f.name}`;
            if (f === by || !isOpen(f) || !foot.has(name)) continue;
            // One finished before has to stay finished.
            if (kind.done && footOf(c, kind.done, kind.name).all.has(name)) continue;
            if (isOnward && isAgreed(f)) limited.add(k.name);
            else
              for (const fill of isAmount(f) ? ["#0"] : answers(f, kind)) {
                const fills = { [f.name]: fill };
                const act: Act = { do: "each", of: "r", kind: kind.name, by: by.name, fills };
                if (fill !== "solve")
                  out.push([...plan.slice(0, to), act, ...unsolved(plan.slice(to))]);
              }
          }
      }
      for (const by of Object.keys(k.d.moves ?? {})) {
        const move = k.d.moves![by]!;
        const sets = [...(move.clears ?? []), ...(k.sets[by] ?? []).map((one) => one.name)];
        const isUseful = sets.some((name) => foot.has(`${k.name}.${name}`));
        if (isUseful && isMoveFrom(k, by, here)) first(asking(k, by, "r"));
      }
      for (const kind of Object.values(c.kinds)) {
        if (kind === k || !foot.has(`${kind.name}.*`)) continue;
        const of = `n${plan.length}`;
        for (const acts of additions(kind, foot, of, plan.slice(0, at))) first(...acts);
      }
      if (foot.has(".today") && !plan.some((a) => a.do === "wait"))
        for (const today of ["far", "solve"])
          first({ do: "wait", of: "", kind: "", fills: { today } });
      return out.filter(isInOrder);
    }

    /** Amounts that would tip one of the comparisons the plan runs into, the last one first. */
    const solutions = (p: Company, plan: Plan, i: number, name: string): Solved[] => {
      const f = c.kinds[plan[i]!.kind]?.fields[name];
      const hole = `hole ${i} ${name}`;
      const seen: NonNullable<Company["seen"]> = [];
      p.every((q) => {
        q.seen = seen;
        attempt(q, plan);
      });
      const exact = new Map<string, Solved>();
      const under: Solved[] = [];
      const step = UNIT / 10 ** placesOf(f?.ty);
      for (const { lin, p: from } of seen.toReversed()) {
        const by = lin.t.get(hole);
        if (!by) continue;
        const rest = plus(lin, { c: 0, t: new Map([[hole, by]]) }, -1);
        const isOurs = (key: string) =>
          p.knows(key) || !/[@!#]|^hole |^far$/.test(key.slice(key.lastIndexOf("[") + 1));
        const at = times(rest, -UNIT / by);
        if (!at || ![...at.t.keys()].every(isOurs) || !from.isWhole(at, placesOf(f?.ty))) continue;
        const key = keyOf(at);
        if (exact.has(key)) continue;
        exact.set(key, { lin: at, from });
        under.push({ lin: { ...at, c: at.c - Math.sign(by) * step }, from });
      }
      // Nothing says how much it should be.
      if (!exact.size && f && f.ty.t !== "date")
        return [1, 0].map((n) => ({ lin: count(n).lin, from: p }));
      return [...[...exact.values()].slice(0, 9), ...under.slice(0, 2)];
    };
    /** What refuses it whatever the company is like, or else the companies where it doesn't work. */
    function run(p: Company, plan: Plan): Outcome {
      for (const [i, act] of plan.entries())
        for (const [name, fill] of Object.entries(act.fills)) {
          if (fill !== "solve") continue;
          let last: Outcome = {
            plan,
            no: { at: i, rank: 0, say: "no amount would do" },
            except: [],
          };
          for (const val of solutions(p, plan, i, name)) {
            const filled = plan.with(i, { ...act, fills: { ...act.fills, [name]: val } });
            const out = run(p, filled);
            if (!out.no) return out;
            const isFurther = out.no.at - last.no!.at || out.no.rank - last.no!.rank;
            if (isFurther > 0) last = out;
          }
          return last;
        }
      const ways = p.every((q) => {
        const except: Except[] = [];
        const no = attempt(q, plan, except);
        return no ? { no, p: q } : except;
      });
      const works = ways.some(({ r }) => Array.isArray(r));
      if (ways.length && !works) return { plan, no: (ways[0]!.r as Except).no, except: [] };
      return { plan, except: ways.flatMap(({ r }) => r) };
    }

    const isEnd = (by: string) => canEnd(k.name, k.d.moves![by]!.to);
    /** Moves one after another to where it can be finished, or to a step known to have a way out. */
    const paths = (from: string, met: ReadonlyArray<string>): string[][] =>
      Object.keys(k.d.moves ?? {}).flatMap((by) => {
        const { to } = k.d.moves![by]!;
        if (!isMoveFrom(k, by, from) || met.includes(to)) return [];
        if (isEnd(by) || good.has(to)) return [[by]];
        return met.length < MOST_ACTS ? paths(to, [...met, to]).map((next) => [by, ...next]) : [];
      });
    const starts: Plan[] = [
      ...(!stage || canEnd(k.name, stage) ? [[]] : []),
      ...paths(stage, [stage])
        .sort((a, b) => a.length - b.length || Number(isEnd(b.at(-1)!)) - Number(isEnd(a.at(-1)!)))
        .slice(0, MOST_PATHS)
        .map((path) => path.map((by) => asking(k, by, "r"))),
    ];
    /** Changing other records takes long to look into, so it comes after what this one can do by itself. */
    const isAcross = (act: Act) => act.do === "each" && c.kinds[act.kind]!.part?.to !== k.name;
    type Next = {
      readonly plan: Plan;
      readonly left: number;
      readonly rank: number;
      /** How many changes in a row got it no further. */
      readonly idle?: number;
    };
    const lastOf = (plan: Plan) => plan.findLast((a) => a.do === "move" && a.of === "r")?.by ?? "";
    /** Goes on with `queue` until something works in every company like `p`, one part of them after another. */
    const isSolved = (p: Company, queue: Next[], seen: Set<string>, isFirst = false): boolean => {
      const offer = (plan: Plan, left: number, rank: number, idle = 0) => {
        const key = keyOfPlan(plan);
        if (!seen.has(key)) queue.push({ plan, left, rank, idle });
        seen.add(key);
      };
      const tried = new Map<string, Reason>();
      const repair = (plan: Plan, no: Reason, was: Next) => {
        const last = lastOf(plan);
        if (!tried.has(last)) tried.set(last, no);
        const left = plan.length - no.at + 1;
        const isFurther = left < was.left || (left === was.left && no.rank > was.rank);
        const idle = isFurther ? 0 : (was.idle ?? 0) + 1;
        if (idle > MOST_IDLE) return;
        for (const next of repairs(plan, no)) offer(next, left, no.rank, idle);
      };
      p.writes = [];
      for (const plan of won) {
        const i = queue.findIndex((x) => keyOfPlan(x.plan) === keyOfPlan(plan));
        if (i < 0) offer(plan, -1, 0);
        else queue[i] = { plan: queue[i]!.plan, left: -1, rank: 0 };
      }
      // The plain ways out are all tried before any that only works at times is looked into.
      const first = new Map<Plan, Outcome>();
      const isPlain = ({ left }: Next) => left < 0 || (isFirst && left === 0);
      for (const { plan } of queue.filter(isPlain).sort((a, b) => a.left - b.left)) {
        const out = run(p, plan);
        if (!out.no && !out.except.length) return true;
        first.set(plan, out);
      }
      // Ranks say nothing between two ways to end, so those take turns.
      const turns = new Map<string, number>();
      const costOf = ({ plan, left }: Next) => left + 2 * plan.filter(isAcross).length;
      const turnOf = (x: Next) => turns.get(lastOf(x.plan)) ?? 0;
      for (let n = 0; queue.length && n < MOST_PLANS; n++) {
        const isBefore = (x: Next, y: Next) =>
          turnOf(x) - turnOf(y) || costOf(x) - costOf(y) || y.rank - x.rank;
        // Of two as good, the one that goes on from the last and the one that waited longest take turns.
        const next = queue.reduce((best, x) => (isBefore(x, best) < n % 2 ? x : best));
        queue.splice(queue.indexOf(next), 1);
        const { plan } = next;
        turns.set(lastOf(plan), turnOf(next) + 1);
        const { plan: filled, no, except } = first.get(plan) ?? run(p, plan);
        reasons = tried;
        if (no) {
          repair(filled, no, next);
          continue;
        }
        const key = keyOfPlan(unsolved(plan));
        won = [
          isHeavy(plan) ? filled : unsolved(plan),
          ...won.filter((one) => keyOfPlan(unsolved(one)) !== key),
        ];
        const isSaved = (x: Except) => {
          const met = new Set(seen);
          const more: Next[] = [];
          for (const next of repairs(filled, x.no)) {
            const nextKey = keyOfPlan(next);
            if (!met.has(nextKey))
              more.push({ plan: next, left: plan.length - x.no.at + 1, rank: x.no.rank });
            met.add(nextKey);
          }
          return isSolved(x.p, [...more, ...queue], met);
        };
        // A first refusal says more than what went wrong with the ways around it.
        return except.every((x) => {
          let is = false;
          try {
            is = isSaved(x);
          } finally {
            if (!is && !x.no.needs) reasons = new Map([...reasons, [lastOf(plan), x.no]]);
          }
          return is;
        });
      }
      const is = p.isRuledOut();
      isShort ||= !is && queue.length > 0;
      return is;
    };
    /** Whether it depends on how far another record has come. Moving that one on may be a way out no plan here takes. */
    const isElsewhere = ({ foot }: Reason) =>
      Object.values(c.kinds).some(
        (kind) =>
          kind !== k &&
          !settled.has(kind.name) &&
          !!foot?.has(`${kind.name}.stage`) &&
          !!Object.keys(kind.d.moves ?? {}).length,
      );
    const failure = (isCut: boolean): Failed => ({
      by: new Map([...reasons].map(([by, no]) => [by, no.say])),
      isCut: isCut || isShort || [...reasons.values()].some(isElsewhere),
    });
    return (): Failed | undefined => {
      try {
        const queue = starts.map((plan) => ({ plan, left: plan.length - 1, rank: 0 }));
        const seen = new Set(starts.map(keyOfPlan));
        return isSolved(at(k.name, stage, settled), queue, seen, true) ? undefined : failure(false);
      } catch (e) {
        if (e !== TOO_MUCH) throw e;
        return failure(true);
      }
    };
  }

  // Which steps have a way out, going on from the ones already known to have one until nothing is added.
  const kinds = Object.values(c.kinds).filter((k) => k.done);
  const settled = new Set<string>();
  const good = { finish: new Map<string, Set<string>>(), forward: new Map<string, Set<string>>() };
  const why = new Map<string, Failed>();
  const failed = new Set<string>();
  /** Kinds where finishing one may take making the next, so there may always be one open. */
  const unending = new Set<string>();
  const stagesOf = (k: CKind) => {
    if (!k.stages.length) return [""];
    if (before) return k.stages;
    const met = new Set([k.stages[0]!]);
    for (const from of met)
      for (const move of Object.values(k.d.moves ?? {}))
        if (move.from.includes(from) && move.to !== "previous") met.add(move.to);
    return [...met];
  };
  /** Whether nothing but the record itself says that it is finished, so finishing another can't undo it. */
  const isLocal = (k: CKind) => {
    const foot = footOf(c, k.done!, k.name);
    return !foot.far.size && !foot.all.has(".today");
  };
  const look = (k: CKind, law: Trap["law"]): boolean => {
    const has = good[law].get(k.name) ?? new Set<string>();
    good[law].set(k.name, has);
    let isFurther = false;
    for (let again = true; again;) {
      again = false;
      for (const stage of stagesOf(k).toReversed()) {
        if (has.has(stage)) continue;
        const ways = [false, ...(k.repeat?.every ? [true] : [])].flatMap((mayComeAgain) =>
          (!settled.size ? [NONE] : fuel === FUEL[0] ? [NONE, settled] : [settled, NONE]).map(
            (first) => ({ first, mayComeAgain }),
          ),
        );
        for (const { first, mayComeAgain } of ways) {
          const others = new Set([...first].filter((kind) => kind !== k.name));
          const key = [
            law,
            fuel,
            mayComeAgain,
            k.name,
            stage,
            ...[...others].sort(),
            "/",
            ...[...has].sort(),
          ].join();
          if (failed.has(key)) continue;
          const no = prover(k, stage, others, has, law === "forward", mayComeAgain)();
          if (no) failed.add(key);
          if (no) {
            // What stands in the way once the others are finished says the most.
            if (first === settled || !settled.size) why.set(`${law} ${k.name}.${stage}`, no);
          } else {
            has.add(stage);
            if (mayComeAgain) unending.add(k.name);
            again = isFurther = true;
            break;
          }
        }
      }
    }
    return isFurther;
  };
  const isAll = (k: CKind, law: Trap["law"]) =>
    stagesOf(k).every((stage) => good[law].get(k.name)?.has(stage));
  for (let again = true, more = 0; again || ++more < FUEL.length;) {
    fuel = FUEL[again ? 0 : more]!;
    again = false;
    for (const k of kinds) {
      if (settled.has(k.name) || (isAll(k, "forward") && !isLocal(k))) continue;
      if (look(k, "forward")) again = true;
      if (isAll(k, "forward") && isLocal(k) && !unending.has(k.name)) {
        settled.add(k.name);
        again = true;
      }
    }
  }
  const traps: Trap[] = [];
  const unknown: Trap[] = [];
  for (const k of kinds) {
    if (isAll(k, "forward")) continue;
    good.finish.set(k.name, new Set(good.forward.get(k.name)));
    fuel = FUEL.at(-1)!;
    if (limited.has(k.name)) look(k, "finish");
    for (const stage of stagesOf(k)) {
      if (good.forward.get(k.name)!.has(stage)) continue;
      const law = good.finish.get(k.name)!.has(stage) ? "forward" : "finish";
      const spot = `${k.name}.${stage}`;
      const { by, isCut } = (why.get(`${law} ${spot}`) ?? why.get(`forward ${spot}`))!;
      (isCut ? unknown : traps).push({
        law,
        at: `kinds.${k.name}${stage ? `.stages.${stage}` : ".done"}`,
        why: inWords(k, stage, law, by, isCut),
      });
    }
  }
  return { traps, unknown, tried: spent.tried };
}

/** The first part of a formula that isn't so, and how many parts before it are. */
const refusedBy = (q: Company, n: Node, of: string, v: number) => {
  const { c } = q.given;
  let met = 0;
  const go = (m: Node, id: string): { node: Node; kind: string } => {
    const kind = q.records.get(q.rep(id)) ?? "";
    if (m.op === "value") return go(c.kinds[m.kind]!.values[m.name]!.node, id);
    if (m.op !== "and") return { node: m, kind };
    if (q.ev(m.a, id, v) !== true) return go(m.a, id);
    met++;
    return go(m.b, id);
  };
  return { ...go(n, of), met };
};
const TODAY: Node = { op: "today", ty: { t: "date", time: false } };
/** The amounts found for it are looked for again. */
const unsolved = (plan: Plan): Plan =>
  plan.map((act) => ({
    ...act,
    fills: Object.fromEntries(
      Object.entries(act.fills).map(([name, x]) => [name, typeof x === "string" ? x : "solve"]),
    ),
  }));
/** Looking for several amounts at once takes too long to do again for every company. */
const isHeavy = (plan: Plan) =>
  unsolved(plan)
    .flatMap((act) => Object.values(act.fills))
    .filter((x) => x === "solve").length > 1;
const keyOfPlan = (plan: Plan) =>
  JSON.stringify(plan, (key, x) => (key === "from" ? undefined : key === "lin" ? keyOf(x) : x));
const said = (name: string) => name.replaceAll("_", " ");
const placesOf = (ty: T | undefined) =>
  ty?.t === "num" || ty?.t === "money" ? (ty.places ?? 0) : 0;
const isEqual = (q: Company, a: Val, b: Val): boolean => {
  if (a === null || b === null) return false;
  if (isNum(a) && isNum(b)) {
    const d = plus(a.lin, b.lin, -1);
    return q.isLeast(d) && q.isLeast(times(d, -1)!);
  }
  return isSym(a) && isSym(b) ? q.isSame(a, b) : a === b;
};
type Pair = { by: string[]; where?: Node | undefined; from?: Node; to?: Node; say: string };
const pairsOf = (k: CKind): Pair[] => [
  ...(k.unique ? [{ by: k.unique.fields, where: k.unique.where, say: k.unique.say }] : []),
  ...(k.apart ? k.apart.by.map((by) => ({ ...k.apart!, by })) : []),
];
const pairFoot = (c: C, k: CKind, { by, where, from, to }: Pair) => {
  const feet = [where, from, to].flatMap((n) => (n ? [footOf(c, n, k.name)] : []));
  return {
    all: new Set([...by.map((f) => `${k.name}.${f}`), ...feet.flatMap((f) => [...f.all])]),
    far: new Set(feet.flatMap((f) => [...f.far])),
  };
};
const doOverlap = (q: Company, from: Node, to: Node, a: string, b: string, v: number) => {
  const [af, at, bf, bt] = [q.ev(from, a, v), q.ev(to, a, v), q.ev(from, b, v), q.ev(to, b, v)];
  if (!isNum(af) || !isNum(at) || !isNum(bf) || !isNum(bt)) return false;
  // A moment isn't known to the hour here, so two that only touch on a day may overlap.
  const isTimed = !!af.timed;
  const isBefore = (x: Num, y: Num) => {
    const d = plus(y.lin, x.lin, -1);
    return isTimed ? q.isLeast(d) : !q.isLeast(times(d, -1)!);
  };
  return isBefore(af, bt) && isBefore(bf, at);
};

function inWords(
  k: CKind,
  stage: string,
  law: Trap["law"],
  by: Failed["by"],
  isCut: boolean,
): string {
  const one = `one of the ${said(k.name)}${stage ? ` at “${said(stage)}”` : ""}`;
  const each = [...by].map(([move, say]) => {
    const plain = say.replace(/[.”]*$/, (end) => (end.includes("”") ? "”" : ""));
    return move ? `“${said(move)}” can be refused: ${plain}.` : `As it is, ${plain}.`;
  });
  const none = isCut ? "The check ran out of time on it." : "No move leads on from there.";
  const because = each.length ? each.join(" ") : none;
  if (law === "forward")
    return `${isCut ? "It isn't sure that" : "Sometimes"} ${one} can be finished${isCut ? " without" : " only by"} writing over what was agreed, dating something back or reopening it. ${because}`;
  const start = isCut
    ? `It isn't sure that ${one} can always be finished.`
    : `Nothing is sure to finish ${one}.`;
  return `${start} ${because} Add a step such as cancelled that nothing can block, or say in the rule when it may still finish.`;
}
