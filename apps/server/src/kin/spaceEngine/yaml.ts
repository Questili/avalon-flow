// @ts-nocheck -- ported from the prototype; its owner removes this line before the engine merges.
/* oxlint-disable */
// A small reader for the YAML that design A uses: nested maps, "- " lists, {flow} and [flow], quotes. Nothing else.
export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
const scalar = (s: string): Json => {
  if (s === "true" || s === "false") return s === "true";
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  return s;
};
function flow(src: string, at: { i: number }): Json {
  const ws = () => {
    while (src[at.i] === " ") at.i++;
  };
  const quoted = () => {
    let out = "";
    at.i++;
    while (src[at.i] !== '"') {
      if (at.i >= src.length) throw new Error(`Unclosed quote: ${src}`);
      if (src[at.i] === "\\") at.i++;
      out += src[at.i++];
    }
    at.i++;
    return out;
  };
  ws();
  const c = src[at.i];
  if (c === '"') return quoted();
  if (c === "[") {
    const out: Json[] = [];
    at.i++;
    ws();
    while (src[at.i] !== "]") {
      out.push(flow(src, at));
      ws();
      if (src[at.i] === ",") at.i++;
      else if (src[at.i] !== "]") throw new Error(`Bad list: ${src}`);
      ws();
    }
    at.i++;
    return out;
  }
  if (c === "{") {
    const out: Record<string, Json> = {};
    at.i++;
    ws();
    while (src[at.i] !== "}") {
      let k = "";
      if (src[at.i] === '"') k = quoted();
      else
        while (src[at.i] !== ":") {
          if (at.i >= src.length) throw new Error(`Bad map: ${src}`);
          k += src[at.i++];
        }
      ws();
      if (src[at.i] !== ":") throw new Error(`Bad map: ${src}`);
      at.i++;
      out[k.trim()] = flow(src, at);
      ws();
      if (src[at.i] === ",") at.i++;
      else if (src[at.i] !== "}") throw new Error(`Bad map: ${src}`);
      ws();
    }
    at.i++;
    return out;
  }
  let s = "";
  while (at.i < src.length && !",]}".includes(src[at.i])) s += src[at.i++];
  return scalar(s.trim());
}
const value = (s: string): Json => {
  if (/^["[{]/.test(s)) {
    const at = { i: 0 };
    const v = flow(s, at);
    if (s.slice(at.i).trim()) throw new Error(`Left over after value: ${s}`);
    return v;
  }
  return scalar(s);
};
type Line = { n: number; s: string };
/** A {flow} or [flow] value may be wrapped over several lines, as the repository's formatter does. */
function wholeValues(lines: Line[]): Line[] {
  const out: Line[] = [];
  const open = (s: string) => {
    const from = /^(?:- )?(?:[^:"{[]+:\s+)?(?=[{[])/.exec(s);
    if (!from) return false;
    const plain = s.slice(from[0].length).replace(/"(?:[^"\\]|\\.)*"/g, "");
    return (plain.match(/[{[]/g) ?? []).length > (plain.match(/[}\]]/g) ?? []).length;
  };
  for (const line of lines) {
    const last = out.at(-1);
    if (last && (open(last.s) || (last.s.endsWith(":") && /^[{[]/.test(line.s))))
      last.s += ` ${line.s}`;
    else out.push({ ...line });
  }
  return out;
}
export function yaml(text: string): Json {
  const lines = wholeValues(
    text
      .split("\n")
      .filter((l) => l.trim() && !l.trim().startsWith("#"))
      .map((l) => ({ n: l.length - l.trimStart().length, s: l.trim() })),
  );
  let i = 0;
  const block = (n: number): Json => {
    if (lines[i].s.startsWith("- ")) {
      const out: Json[] = [];
      while (i < lines.length && lines[i].n === n && lines[i].s.startsWith("- ")) {
        const rest = lines[i].s.slice(2);
        if (/^["[{]/.test(rest)) {
          out.push(value(rest));
          i++;
        } else {
          lines[i] = { n: n + 2, s: rest };
          out.push(block(n + 2));
        }
      }
      return out;
    }
    const out: Record<string, Json> = {};
    while (i < lines.length && lines[i].n === n && !lines[i].s.startsWith("- ")) {
      const m = /^([^:]+):(?:\s+(.*))?$/.exec(lines[i].s);
      if (!m) throw new Error(`Can't read line: ${lines[i].s}`);
      i++;
      if (m[2] !== undefined) out[m[1]] = value(m[2]);
      else if (i < lines.length && lines[i].n > n) out[m[1]] = block(lines[i].n);
      else out[m[1]] = null;
    }
    return out;
  };
  const v = block(lines[0].n);
  if (i !== lines.length) throw new Error(`Stopped at: ${lines[i].s}`);
  return v;
}
