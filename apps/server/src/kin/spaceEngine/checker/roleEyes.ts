// roleEyes.ts: one situation as a role sees it, beside the same situation without what it can't open.
import { CLOSED } from "../closes.ts";
import type { C, Node } from "../lang.ts";
import {
  decide as realDecide,
  eyes,
  fieldFor,
  find,
  follow,
  seer,
  view as realView,
  type Answer,
  type Cmd,
  type State,
  type View,
  type Who,
} from "../engine.ts";
import { type Rec } from "../reader.ts";
import { allReads, grantsBy, standsOnFull, topKind } from "../sight.ts";
import type { RoleProof } from "./roleProof.ts";

const J = JSON.stringify;
export type Leak = {
  readonly law: "hidden" | "told";
  readonly at: string;
  readonly why: string;
  readonly by?: Cmd;
};
export type Engine = {
  readonly view: (s: State, who: Who) => View;
  readonly decide: (s: State, who: Who, cmd: Cmd) => Answer;
};
export const engineOf = (c: C): Engine => ({
  view: (s, who) => realView(c, s, who),
  decide: (s, who, cmd) => realDecide(c, s, who, [cmd]),
});

/** Hidden records that decide whether a shown one is shown: its access was written that way. */
function heldUp(c: C, role: string, s: State, see: (r: Rec) => boolean): Set<string> {
  const out = new Set<string>();
  for (const [kind, rs] of Object.entries(s.by)) {
    const k = c.kinds[kind]!;
    const paths = (k.part ? [] : grantsBy(c, role, kind)).flatMap(({ see: test }) =>
      test ? allReads(c, test, kind).filter((r) => r.steps.length) : [],
    );
    for (const r of rs) if (see(r)) for (const read of paths) follow(s, r, read.steps, out);
  }
  const above = (r: Rec) => {
    for (const f of c.kinds[r.kind]!.follows) if (typeof r.f[f] === "string") out.add(r.f[f]);
  };
  for (const r of Object.values(s.by).flat()) if (see(r)) above(r);
  // What hides a held record has to stay as well, or it would come into view. A set grows while it is read.
  for (const id of out) {
    const r = find(s, id);
    if (r) above(r);
  }
  return out;
}
/** The same situation without the records this role can't open. Undefined when it opens them all. */
export function withoutHidden(c: C, role: string, s: State, who: Who): State | undefined {
  const see = seer(c, s, who)!;
  const holds = heldUp(c, role, s, see);
  const by = Object.fromEntries(
    Object.entries(s.by).map(([k, rs]) => [k, rs.filter((r) => see(r) || holds.has(r.id))]),
  );
  return Object.entries(by).every(([k, rs]) => rs.length === s.by[k]!.length)
    ? undefined
    : { ...s, by };
}

/** Everything that differs and that no card says. */
export function* leaks(
  c: C,
  role: string,
  s: State,
  bare: State,
  who: Who,
  cmds: ReadonlyArray<Cmd>,
  proof: RoleProof,
  engine: Engine,
): Generator<Leak> {
  const [a, b] = [engine.view(s, who), engine.view(bare, who)];
  const isFull = (node: Node, kind: string) => standsOnFull(c, who, node, kind);
  for (const f of Object.keys(a.figures))
    if (
      !isFull(c.figures[f]!.node, "") &&
      (J(a.figures[f]) !== J(b.figures[f]) || J(a.months[f]) !== J(b.months[f]))
    )
      yield {
        law: "hidden",
        at: `figures.${f}`,
        why: `${role} can't open some records, but they change it from ${J(b.figures[f])} to ${J(a.figures[f])}.`,
      };
  for (const key of Object.keys(a.splits)) {
    const f = key.split(" by ")[0]!;
    if (!isFull(c.figures[f]!.node, "") && J(a.splits[key]) !== J(b.splits[key]))
      yield {
        law: "hidden",
        at: `figures.${key}`,
        why: `${role} can't open some records, but they change ${key} from ${J(b.splits[key])} to ${J(a.splits[key])}.`,
      };
  }
  for (const [k, rs] of Object.entries(a.records)) {
    if (J(rs.map((r) => r.id)) !== J(b.records[k]!.map((r) => r.id))) {
      yield {
        law: "hidden",
        at: `roles.${role}.${k}.see`,
        why: `Which ${k} ${role} sees depends on records they can't open.`,
      };
      continue;
    }
    for (const [i, r] of rs.entries())
      for (const f of Object.keys(r)) {
        if (J(r[f]) === J(b.records[k]![i]![f])) continue;
        const v = c.kinds[k]!.values[f];
        if (v && (grantsBy(c, role, k).some((g) => g.full.has(f)) || isFull(v.node, k))) continue;
        yield {
          law: "hidden",
          at: `kinds.${k}.${f}`,
          why: `${role} sees it change from ${J(b.records[k]![i]![f])} to ${J(r[f])} because of a record they can't open.`,
        };
      }
  }
  for (const d of c.lists) {
    const [one, two] = [a.lists[d.id], b.lists[d.id]];
    if (!one || !two || (d.where && isFull(d.where, d.kind))) continue;
    if (one.count !== two.count)
      yield {
        law: "hidden",
        at: `screens.${d.id}`,
        why: `${role} counts ${one.count}, but can open only ${two.count}.`,
      };
  }
  const see = seer(c, s, who)!;
  for (const cmd of cmds) {
    const k = cmd.do === "add" ? cmd.kind : cmd.id.slice(0, cmd.id.lastIndexOf(":"));
    if (!grantsBy(c, role, k).length || (cmd.do !== "add" && !see(find(s, cmd.id)!))) continue;
    const p = engine.decide(s, who, cmd);
    const q = engine.decide(bare, who, cmd);
    if ("ok" in p && "ok" in q) {
      const [made, other] = [p.wrote[0]!, q.wrote[0]!];
      const [eye, less] = [eyes(c, p.state, who), eyes(c, q.state, who)];
      // Whether it is theirs to open afterwards may rest on something hidden, which the card says.
      if (eye.see!(made) !== less.see!(other) && proof.access.has(topKind(c, k))) continue;
      // Something their own act opens to them counts from then on, as their access says.
      const opened = Object.values(s.by)
        .flat()
        .some((r) => !see(r) && eye.see!(find(p.state, r.id)!));
      for (const f of [
        ...Object.keys(c.kinds[k]!.fields),
        ...(opened ? [] : Object.keys(c.kinds[k]!.values)),
      ]) {
        const v = c.kinds[k]!.values[f];
        if (v && (grantsBy(c, role, k).some((g) => g.full.has(f)) || isFull(v.node, k))) continue;
        const [now, then] = [fieldFor(eye, made, f), fieldFor(less, other, f)];
        if (now === undefined || J(now) === J(then)) continue;
        yield {
          law: "told",
          at: `roles.${role}.${k}.${f}`,
          why: `After this ${role} sees ${f} as ${J(now)}, and would see ${J(then ?? null)} if the hidden records didn't exist.`,
          by: cmd,
        };
        break;
      }
    }
    const said = (x: Answer) => ("ok" in x ? "ok" : "ask" in x ? `ask ${x.ask}` : x.no);
    if (said(p) === said(q)) continue;
    const isHidden = (x: Answer) => "no" in x && x.rule === "hidden";
    if ("no" in p && "no" in q && (isHidden(p) || isHidden(q))) continue;
    // A new one of theirs may be theirs to open only because of something hidden, which the card says.
    if ("no" in q && q.rule === "role" && proof.access.has(topKind(c, k))) continue;
    const refusals = [p, q].flatMap((x, i) => {
      if (!("no" in x)) return [];
      // A hidden refusal names no rule, so the owner's answer to the same request does.
      const named = isHidden(x)
        ? engine.decide(i ? bare : s, { id: who.id, owner: true, roles: [] }, cmd)
        : x;
      if ("no" in named) return [{ name: `${named.at ?? k}.${named.rule}`, rule: named.rule }];
      return x.at && c.kinds[x.at]?.unique?.takesOver
        ? [{ name: `${x.at}.unique`, rule: "unique" }]
        : [];
    });
    const act = cmd.do === "move" ? cmd.by : cmd.do;
    // Of two refusals the one asked first is the one that came out differently.
    const asked = ({ rule }: { rule: string }) =>
      rule === "needs" || rule === CLOSED
        ? 0
        : c.kinds[k]!.only[act]?.some((r) => r.name === rule)
          ? 1
          : 2;
    const first = Math.min(...refusals.map(asked));
    const turned = refusals.filter((r) => asked(r) === first).map((r) => r.name);
    if (turned.length && turned.every((name) => proof.rests.has(name))) continue;
    yield isHidden(p) || isHidden(q)
      ? {
          law: "told",
          at: `roles.${role}.${k}`,
          why: `A refusal by ${refusals.map((r) => r.name).join()} rests on hidden records and is not on the card.`,
          by: cmd,
        }
      : {
          law: "told",
          at: `roles.${role}.${k}`,
          why: `${role} is answered "${said(p)}", and would be answered "${said(q)}" if the hidden records didn't exist.`,
          by: cmd,
        };
  }
}
