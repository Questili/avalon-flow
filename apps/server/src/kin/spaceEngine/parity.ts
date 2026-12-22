// @ts-nocheck -- ported from the prototype; its owner removes this line before the engine merges.
/* oxlint-disable */
// parity.ts: the in-memory reader against the generated SQL, for the owner and every role, on states the explorer reached.
import { compile, type Def } from "./lang.ts";
import { view, type Person } from "./engine.ts";
import { openStore, plainly, plan, sqlView } from "./sql.ts";
import type { State } from "./engine.ts";
export function parity(
  def: Def,
  states: State[],
  twist?: (sql: string) => string,
  late: () => boolean = () => false,
): { screens: number; answers: number; ms: number; differ?: string; longest: number; cut: boolean } {
  const { c } = compile(def),
    st = openStore(c),
    t = performance.now();
  let screens = 0,
    answers = 0,
    differ: string | undefined,
    longest = 0,
    cut = false;
  const people: Person[] = [
      { name: "owner", role: "owner" },
      ...Object.keys(c.roles).map((role) => ({ name: "ana", role })),
    ],
    plans = people.map((p) => plan(c, p.role));
  if (twist)
    for (const p of plans)
      for (const f of Object.values(p.figures))
        for (const q of [f.all, f.month, f.none]) if (q) q.text = twist(q.text);
  JSON.stringify(plans, (k, v) => {
    if (typeof v === "string" && v.length > longest) longest = v.length;
    return k === "node" ? undefined : v;
  });
  const flat = (o: any, at = "", out: Record<string, string> = {}) => {
    if (o && typeof o === "object")
      for (const [k, v] of Object.entries(o)) flat(v, `${at}/${k}`, out);
    else out[at] = JSON.stringify(o);
    return out;
  };
  outer: for (const s of states) {
    if (late()) {
      cut = true;
      break;
    }
    st.db.exec("BEGIN");
    st.load(s);
    for (const [i, who] of people.entries())
      for (const page of [1e9, 1]) {
        const { waits: _, ...mem } = view(c, s, who, page === 1e9 ? Infinity : page),
          a = plainly(mem),
          b = plainly(sqlView(c, st, plans[i], who, s.today, page));
        screens++;
        answers += Object.keys(a.records).length + Object.keys(a.figures).length;
        if (JSON.stringify(a) !== JSON.stringify(b)) {
          const x = flat(a),
            y = flat(b),
            k = [...new Set([...Object.keys(x), ...Object.keys(y)])].find((q) => x[q] !== y[q]);
          if (k) {
            differ = `${who.role} ${k}: reader ${x[k]}, SQL ${y[k]}; ${JSON.stringify(s.by).slice(0, 700)}`;
            break outer;
          }
        }
      }
    st.db.exec("ROLLBACK");
  }
  st.db.close();
  return { screens, answers, ms: performance.now() - t, differ, longest, cut };
}
