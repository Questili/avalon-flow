// @ts-nocheck -- ported from the prototype; its owner removes this line before the engine merges.
/* oxlint-disable */
// Runs a definition's own stories through decide() and the formula reader.
import { compile, type C, type Def, type Node } from "./lang.ts";
import {
  cx,
  decide,
  DECIMALS,
  empty,
  find,
  HOME,
  isDone,
  kindOfId,
  run,
  type Answer,
  type Cmd,
  type Person,
  type State,
} from "./engine.ts";
export function major(ty: { t: string; cur?: string }, v: any, cur: string): any {
  if (v === null || v === undefined || ty.t !== "money") return v;
  if (ty.cur === "each") {
    const e = Object.entries(v as Record<string, number>).filter(([, n]) => n !== 0);
    return !e.length ? 0 : e.length === 1 ? e[0][1] / 10 ** DECIMALS[e[0][0]] : v;
  }
  return v / 10 ** DECIMALS[cur];
}
export function playExamples(c: C, def: Def = c.def): string[] {
  const wrong: string[] = [];
  (def.examples ?? []).forEach((ex, n) => {
    let s = empty(c, ex.today),
      req = 0;
    const ids: Record<string, string> = {},
      who: Person = { name: ex.me ?? "owner", role: "owner" };
    const vals = (kind: string, w: Record<string, any> = {}, id?: string) =>
      Object.fromEntries(
        Object.entries(w).map(([f, v]) => {
          const ty = c.kinds[kind]?.fields[f]?.ty;
          if (!ty) return [f, v];
          if (ty.t === "link") return [f, ids[v] ?? v];
          if (ty.t === "money") return [f, Math.round(v * 10 ** DECIMALS[HOME])];
          return [f, ty.t === "text" || ty.t === "file" ? String(v) : v];
        }),
      );
    const doIt = (st: any): Answer => {
      const cmd: Cmd = st.add
        ? { do: "add", kind: st.add, with: vals(st.add, st.with), req: `r${++req}` }
        : st.edit
          ? { do: "edit", id: ids[st.edit], with: vals(kindOfId(ids[st.edit]), st.with) }
          : st.move
            ? {
                do: "move",
                id: ids[st.move],
                by: st.by,
                with: vals(kindOfId(ids[st.move]), st.with),
              }
            : { do: "reverse", id: ids[st.reverse], req: `r${++req}` };
      return decide(c, s, who, cmd);
    };
    for (const [i, st] of ex.steps.entries()) {
      const at = `story ${n + 1} step ${i + 1}`;
      try {
        if (st.expect)
          for (const [name, want] of Object.entries(st.expect)) {
            const [a, b] = name.split("."),
              x = cx(c, s, who.name);
            let got: any, nd: Node | undefined;
            if (!b) {
              nd = c.figures[a]?.node;
              got = nd && major(nd.ty as any, run(x, nd), HOME);
            } else {
              const r = find(s, ids[a])!,
                k = c.kinds[r.kind];
              if (b === "done") got = isDone(x, k, r);
              else if (b === "stage") got = r.stage;
              else {
                nd = k.values[b]?.node;
                const ty = (nd ?? k.fields[b])?.ty;
                got = ty && major(ty as any, nd ? run(x, nd, r) : (r.f[b] ?? null), r.cur);
              }
            }
            if (got !== want)
              wrong.push(
                `${at}: ${name} is ${JSON.stringify(got)}, the story says ${JSON.stringify(want)}`,
              );
          }
        else if (st.refuse) {
          const a = doIt(st.refuse);
          if (!("no" in a))
            wrong.push(`${at}: allowed, but the story says it is refused (${st.because})`);
          else if (a.rule !== st.because)
            wrong.push(`${at}: refused by ${a.rule}, the story says ${st.because}`);
        } else {
          const a = doIt(st);
          if (!("ok" in a)) {
            wrong.push(
              `${at}: ${"no" in a ? `refused (${a.rule}: ${a.no})` : "asked if it is the same one"}`,
            );
            return;
          }
          s = a.state;
          if (st.as) ids[st.as] = a.wrote[0].id;
        }
      } catch (e) {
        wrong.push(`${at}: ${(e as Error).message}`);
        return;
      }
    }
  });
  return wrong;
}
