import * as Schema from "effect/Schema";
import { sha256Hex } from "../shortHash.ts";

// Cache offsets, not code, on the head's review event. Only replay them on identical text.
export const DiffSelection = Schema.Struct({
  digest: Schema.String,
  omitted: Schema.Int,
  skip: Schema.Array(Schema.Tuple([Schema.Int, Schema.Int])),
});

const files = (text: string) => (text === "" ? [] : text.split(/(?<=\n)(?=diff --git )/));

const paths = (file: string) => {
  const header = file.split("\n", 1)[0]!;
  if (!header.startsWith("diff --git a/")) return undefined;
  const pair = header.slice("diff --git a/".length).split(" b/");
  return pair.length === 2 ? pair : undefined;
};

const hunks = (file: string) =>
  Array.from(file.matchAll(/\n@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/g), (m) => ({
    at: m.index + 1,
    old: { line: Number(m[1]), end: Number(m[1]) + Number(m[2] ?? 1) },
    next: { line: Number(m[3]), end: Number(m[3]) + Number(m[4] ?? 1) },
  }));

const coverage = (text: string) => {
  const own = new Map<string, ReturnType<typeof hunks>>();
  for (const file of files(text)) {
    const pair = paths(file);
    if (!pair) return undefined;
    const changes = pair[0] === pair[1] ? hunks(file) : [];
    for (const path of new Set(pair)) own.set(path, own.has(path) ? [] : changes);
  }
  return own;
};

// Both comparisons list hunks in line order, so each side only advances.
const touches = (changes: ReturnType<typeof hunks> = []) => {
  let i = 0;
  return ({ line, end }: { line: number; end: number }) => {
    while (i < changes.length && changes[i]!.next.end < line) i++;
    return i < changes.length && changes[i]!.next.line <= end;
  };
};

// The new sides of the two PR diffs are exactly the old and new coordinates of the
// range. Keep a hunk touching either (including context, deletions and resolved conflicts).
export const selectChanges = (range: string, before: string, after: string) => {
  const a = coverage(before);
  const b = coverage(after);
  if (!a || !b) return undefined;
  const skip: [number, number][] = [];
  let omitted = 0;
  let end = 0;
  for (const file of files(range)) {
    const offset = end;
    end += file.length;
    const pair = paths(file);
    if (!pair) continue;
    if (pair.some((path) => a.has(path) || b.has(path))) {
      if (pair[0] !== pair[1] || /\n(?:old|new|deleted file|new file) mode /.test(file)) continue;
      const left = a.get(pair[0]!);
      const right = b.get(pair[1]!);
      const patches = hunks(file);
      if (left?.length === 0 || right?.length === 0 || !patches.length) continue;
      const inA = touches(left);
      const inB = touches(right);
      const unrelated: [number, number][] = [];
      for (const [i, { old, next, at }] of patches.entries()) {
        if (inA(old) || inB(next)) continue;
        unrelated.push([offset + at, offset + (patches[i + 1]?.at ?? file.length)]);
      }
      if (unrelated.length < patches.length) {
        skip.push(...unrelated);
        continue;
      }
    }
    skip.push([offset, end]);
    omitted++;
  }
  return skip.length ? { digest: sha256Hex(range), skip, omitted } : undefined;
};

export const reviewText = (
  text: string,
  baseRef: string,
  selection?: typeof DiffSelection.Type,
) => {
  let start = 0;
  let kept = "";
  for (const [from, to] of selection?.skip ?? []) {
    kept += text.slice(start, from);
    start = to;
  }
  const n = selection?.omitted ?? 0;
  const count = `${n} ${n === 1 ? "file" : "files"}`;
  const note = !selection
    ? ""
    : n === 0
      ? `Changes only from merging ${baseRef} in shared files are not shown.\n`
      : selection.skip.length > n
        ? `${count} and other changes only from merging ${baseRef} in shared files are not shown.\n`
        : `${count} changed only by merging ${baseRef} ${n === 1 ? "is" : "are"} not shown.\n`;
  // Only redundant headers of regular text patches: keep modes (a symlink's too), renames
  // and binary identities.
  return (
    note +
    (kept + text.slice(start)).replace(
      /^(diff --git [^\n]+\n(?:new file mode \d+\n|deleted file mode \d+\n)?)index [a-f0-9]+\.\.[a-f0-9]+(?: 100(?:644|755))?\n--- [^\n]+\n\+\+\+ [^\n]+\n(?=@@ )/gm,
      "$1",
    )
  );
};
