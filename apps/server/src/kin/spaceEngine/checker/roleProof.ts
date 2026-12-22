// roleProof.ts: shows from the formulas alone that records a role can't open change nothing it sees or is told.
import { inside, type C, type CKind, type Node, type Step } from "../lang.ts";
import { allReads, grantOf, maySet, shows, topKind } from "../sight.ts";

// Every answer goes through `eyes`, which leaves hidden records out. Taking one away can then only change who may
// open what, what is filled in, what is refused, and a value given in full, which the card names. A link to a
// missing record is blank, and only `blank`, `has`, sums and counts turn a blank into another answer.
// The search in check.ts and proof/ is there to prove this wrong.

const stepKind = (step: Step) => ("up" in step ? step.to : "down" in step ? step.down : step.all);

export type RoleProof = {
  /** What could let something hidden through. None means nothing has to be tried. */
  readonly holes: ReadonlyArray<string>;
  /** Rules this role runs into that stand on something it can't open, as `kind.rule`. */
  readonly rests: ReadonlySet<string>;
  /** Kinds whose own access stands on records this role can't open. */
  readonly access: ReadonlyMap<string, ReadonlyArray<string>>;
};

export function proveRole(
  c: C,
  role: string,
  when: ReadonlyMap<
    string,
    ReadonlyArray<{ check: { kind: string; name: string; reads: ReturnType<typeof allReads> } }>
  >,
): RoleProof {
  const holes = new Set<string>();
  const opens = new Map<string, boolean>();
  /** Whether this role opens every record of a kind there can be. */
  const isOpen = (kind: string): boolean => {
    const had = opens.get(kind);
    if (had !== undefined) return had;
    opens.set(kind, false);
    const k = c.kinds[kind];
    if (!k) return false;
    const grant = grantOf(c, role, kind);
    const above = [...k.follows.map((f) => linkTo(k, f)), ...(k.part ? [k.part.to] : [])];
    const all = !!grant && !grant.see && above.every((to) => to !== undefined && isOpen(to));
    opens.set(kind, all);
    return all;
  };
  const passes = (steps: ReadonlyArray<Step>) => steps.map(stepKind).filter((to) => !isOpen(to));

  /** Whether a record this role can't open may have a part in the answer. `sent` are links it filled in itself. */
  const isShaky = (n: Node, sent?: ReadonlySet<string>): boolean => {
    if (n.op === "value") return isShaky(c.kinds[n.kind]!.values[n.name]!.node, sent);
    if (n.op === "agg") return !isOpen(n.kind) || inside(n).some((m) => isShaky(m));
    if (n.op === "via") return (!isOpen(n.to) && !sent?.has(n.link)) || isShaky(n.x);
    if (n.op === "currency") {
      let atKind = n.kind;
      let first = true;
      for (const link of n.cur.startsWith("@") ? n.cur.slice(1).split(".").filter(Boolean) : []) {
        const to = linkTo(c.kinds[atKind]!, link);
        if (!to) break;
        if (!isOpen(to) && !(first && sent?.has(link))) return true;
        atKind = to;
        first = false;
      }
      return false;
    }
    return inside(n).some((m) => isShaky(m, sent));
  };
  /** Without the hidden records the answer is the same or blank, never another. */
  const onlyBlanks = (n: Node): boolean => {
    if (!isShaky(n)) return true;
    if (n.op === "value") return onlyBlanks(c.kinds[n.kind]!.values[n.name]!.node);
    if (n.op === "blank" || n.op === "has" || n.op === "agg") return false;
    return inside(n).every(onlyBlanks);
  };
  /** Without the hidden records it never comes to this answer where it had another. */
  const neverTurns = (n: Node, to: string | number | boolean): boolean => {
    if (onlyBlanks(n)) return true;
    switch (n.op) {
      case "value":
        return neverTurns(c.kinds[n.kind]!.values[n.name]!.node, to);
      case "via":
        return neverTurns(n.x, to);
      case "and":
      case "or":
        return neverTurns(n.a, to) && neverTurns(n.b, to);
      case "not":
        return neverTurns(n.a, !to);
      case "blank":
        return to === false && onlyBlanks(n.a);
      case "has":
        return to === true && onlyBlanks(n.a) && onlyBlanks(n.b);
      case "if": {
        const could = (branch: Node) => branch.op !== "lit" || branch.v === to;
        return (
          (!could(n.a) || (neverTurns(n.c, true) && neverTurns(n.a, to))) &&
          (!could(n.b) || (neverTurns(n.c, false) && neverTurns(n.b, to)))
        );
      }
      case "in":
        return neverTurnsAny(n.a, n.of, n.not ? !to : !!to);
      case "cmp":
        if (n.b.op === "lit" && (n.o === "=" || n.o === "!="))
          return neverTurnsAny(n.a, [n.b.v], n.o === "=" ? !!to : !to);
        return to === true && (n.o === ">" || n.o === ">=") && !isShaky(n.b) && onlyFewer(n.a);
      default:
        return false;
    }
  };
  /** The same for coming to one of these, or to one of the others. */
  const neverTurnsAny = (n: Node, of: ReadonlyArray<string | number>, isOne: boolean): boolean => {
    if (isOne) return of.every((v) => neverTurns(n, v));
    return n.ty.t === "choice" && n.ty.of.every((v) => of.includes(v) || neverTurns(n, v));
  };
  const onlyFewer = (n: Node): boolean =>
    n.op === "value"
      ? onlyFewer(c.kinds[n.kind]!.values[n.name]!.node)
      : n.op === "agg" &&
        n.fn === "count" &&
        !n.from &&
        !n.to &&
        (!n.where || neverTurns(n.where, true));

  const mine = Object.values(c.kinds).filter((k) => grantOf(c, role, k.name));
  const access = new Map<string, ReadonlyArray<string>>();
  for (const k of mine) {
    const see = k.part ? undefined : grantOf(c, role, k.name)!.see;
    if (!see) continue;
    const through = [...new Set(allReads(c, see, k.name).flatMap((r) => passes(r.steps)))];
    if (through.length) access.set(k.name, through);
    if (!neverTurns(see, true)) holes.add(`who can open ${k.name} turns on ${through.join(", ")}`);
  }

  const rests = new Set<string>();
  for (const k of mine) {
    const grant = grantOf(c, role, k.name)!;
    const top = topKind(c, k.name);
    const mayAdd = grant.do.has("add") || (top !== k.name && grant.do.has("edit"));
    if (!grant.do.size) continue;
    /** Fields the app fills in from something hidden, or from such a field. */
    const filled = new Set<string>();
    const fills = (name: string, node: Node, by: string, sent?: ReadonlySet<string>) => {
      const stands =
        isShaky(node, sent) ||
        allReads(c, node, k.name).some((r) => !r.steps.length && filled.has(r.name));
      if (!stands) return;
      filled.add(name);
      if (shows(c, grant, k.name, name))
        holes.add(`${by} ${k.name}.${name} from what they can't open`);
    };
    if (mayAdd) {
      const sent = new Set(
        Object.values(k.fields)
          .filter((f) => !f.start && maySet(c, grant, k.name, f.name))
          .map((f) => f.name),
      );
      for (const f of Object.values(k.fields))
        if (f.start) fills(f.name, f.start, "adding one fills in", sent);
    }
    for (const move of Object.keys(k.d.moves ?? {}))
      if (grant.do.has(move)) {
        for (const { name, node } of k.sets[move] ?? []) fills(name, node, `"${move}" fills in`);
        const mk = k.makes[move];
        if (mk) {
          const targetGrant = grantOf(c, role, mk.kind);
          for (const { name, node } of mk.with) {
            const unseen = allReads(c, node, k.name).some(
              (r) => r.kind === k.name && !r.steps.length && !shows(c, grant, k.name, r.name),
            );
            if ((isShaky(node) || unseen) && targetGrant && shows(c, targetGrant, mk.kind, name))
              holes.add(`"${move}" copies into ${mk.kind}.${name} from what they can't open`);
          }
          if (mk.once && !isOpen(mk.kind)) rests.add(`${mk.kind}.once`);
          if (!isOpen(mk.kind)) rests.add(`${mk.kind}.add`);
        }
      }
    const asked = [
      ...Object.entries(k.only).flatMap(([step, rules]) =>
        grant.do.has(step) || (step === "add" && mayAdd) ? rules : [],
      ),
      ...[...when].flatMap(([key, watching]) =>
        key.startsWith(`${k.name}.`) ? watching.map((w) => w.check) : [],
      ),
    ];
    for (const check of asked)
      if (
        !isOpen(check.kind) ||
        check.reads.some((r) => passes(r.steps).length || (r.kind === k.name && filled.has(r.name)))
      )
        rests.add(`${check.kind}.${check.name}`);
  }

  return { holes: [...holes], rests, access };
}
function linkTo(k: CKind, field: string): string | undefined {
  const ty = k.fields[field]?.ty;
  return ty?.t === "link" ? ty.to : undefined;
}
