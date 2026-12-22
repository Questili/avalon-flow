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
  type Who,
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
    let s = empty(c, ex.today);
    const ids: Record<string, string> = {},
      who: Who = { id: ex.me ?? "owner", owner: true, roles: [] };
    const now: Record<string, string> = {}; // ids named inside one `together` step, by the kind they have
    const vals = (kind: string, w: Record<string, any> = {}, id?: string) =>
      Object.fromEntries(
        Object.entries(w).map(([f, v]) => {
          const ty = c.kinds[kind]?.fields[f]?.ty;
          if (!ty) return [f, v];
          if (ty.t === "link") return [f, now[v] ? `$${v}` : (ids[v] ?? v)];
          if (ty.t === "links")
            return [f, (v as string[]).map((x) => (now[x] ? `$${x}` : (ids[x] ?? x)))];
          if (ty.t === "money") return [f, Math.round(v * 10 ** DECIMALS[HOME])];
          return [f, ty.t === "text" || ty.t === "file" ? String(v) : v];
        }),
      );
    const idOf = (name: string) => (now[name] ? `$${name}` : ids[name]!);
    const kindOf = (name: string) => now[name] ?? kindOfId(ids[name]!);
    const command = (st: any): Cmd => {
      if (st.add) {
        const cmd: Cmd = { do: "add", kind: st.add, with: vals(st.add, st.with), as: st.as };
        if (st.as) now[st.as] = st.add;
        return cmd;
      }
      if (st.edit)
        return { do: "edit", id: idOf(st.edit), with: vals(kindOf(st.edit), st.with) };
      if (st.move)
        return { do: "move", id: idOf(st.move), by: st.by, with: vals(kindOf(st.move), st.with) };
      return { do: "reverse", id: idOf(st.reverse) };
    };
    const doIt = (st: any): Answer => {
      const cmds = (st.together ?? [st]).map(command);
      for (const k of Object.keys(now)) delete now[k];
      return decide(c, s, who, cmds);
    };
    for (const [i, st] of ex.steps.entries()) {
      const at = `story ${n + 1} step ${i + 1}`;
      try {
        if (st.expect)
          for (const [name, want] of Object.entries(st.expect)) {
            const [a, b] = name.split("."),
              x = cx(c, s, who.id);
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
                nd = k.values[b]?.node ?? k.facts[b];
                const ty = (nd ?? k.fields[b])?.ty;
                got = ty && major(ty as any, nd ? run(x, nd, r) : (r.f[b] ?? null), r.cur);
              }
            }
            if (JSON.stringify(got) !== JSON.stringify(want))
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
          Object.assign(ids, a.names);
        }
      } catch (e) {
        wrong.push(`${at}: ${(e as Error).message}`);
        return;
      }
    }
  });
  return wrong;
}
