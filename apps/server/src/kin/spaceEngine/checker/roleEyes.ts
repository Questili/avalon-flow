// roleEyes.ts: one situation as a role sees it, beside the same situation without what it can't open.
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
import { allReads, grantOf, standsOnFull } from "../sight.ts";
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
    const see1 = k.part ? undefined : grantOf(c, role, kind)?.see;
    const paths = see1 ? allReads(c, see1, kind).filter((r) => r.steps.length) : [];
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
        if (v && (grantOf(c, role, k)?.full.has(f) || isFull(v.node, k))) continue;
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
    if (!grantOf(c, role, k) || (cmd.do !== "add" && !see(find(s, cmd.id)!))) continue;
    const p = engine.decide(s, who, cmd);
    if ("no" in p && p.rule === "role") continue;
    const q = engine.decide(bare, who, cmd);
    if ("ok" in p && "ok" in q) {
      const [made, other] = [p.wrote[0]!, q.wrote[0]!];
      const eye = eyes(c, p.state, who);
      for (const f of Object.keys(c.kinds[k]!.fields)) {
        if (f in ("with" in cmd ? (cmd.with ?? {}) : {}) || J(made.f[f]) === J(other.f[f]))
          continue;
        if (fieldFor(eye, made, f) === undefined) continue;
        yield {
          law: "told",
          at: `roles.${role}.${k}.${f}`,
          why: `The app fills in ${f} as ${J(made.f[f])} for ${role}, and would fill in ${J(other.f[f])} if the hidden records didn't exist.`,
          by: cmd,
        };
      }
    }
    const said = (x: Answer) => ("ok" in x ? "ok" : "ask" in x ? `ask ${x.ask}` : x.no);
    if (said(p) === said(q)) continue;
    const isHidden = (x: Answer) => "no" in x && x.rule === "hidden";
    if ("no" in p && "no" in q && (isHidden(p) || isHidden(q))) continue;
    // A new one of theirs may be theirs to open only because of something hidden, which the card says.
    if ("no" in q && q.rule === "role" && proof.access.has(k)) continue;
    const refusals = [p, q].flatMap((x, i) => {
      if (!("no" in x)) return [];
      // A hidden refusal names no rule, so the owner's answer to the same request does.
      const named = isHidden(x)
        ? engine.decide(i ? bare : s, { id: who.id, owner: true, roles: [] }, cmd)
        : x;
      return "no" in named
        ? [`${named.at}.${named.rule}`]
        : x.at && c.kinds[x.at]?.unique?.takesOver
          ? [`${x.at}.unique`]
          : [];
    });
    if (refusals.length && refusals.every((name) => proof.rests.has(name))) continue;
    yield isHidden(p) || isHidden(q)
      ? {
          law: "told",
          at: `roles.${role}.${k}`,
          why: `A refusal by ${refusals.join()} rests on hidden records and is not on the card.`,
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
