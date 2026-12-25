import { isPair, isScalar, parseDocument, visit, type Pair } from "yaml";

import { awakeWith } from "../asleep.ts";
import type { Company, KeptSpace, Source } from "../types.ts";
import { readBody } from "./body.ts";
import type { SpaceDraft } from "./drafts.ts";
import { defsOf, neededDrafts, readWhole, withoutSpace, type Whole } from "./whole.ts";

const keyOf = (one: unknown) =>
  isPair(one) ? String(isScalar(one.key) ? one.key.value : one.key) : undefined;
/** Below these a name is a kind's. */
const NAMES_KINDS = new Set(["kinds", "uses"]);
/** After these a name is a kind's, or a step's or field's that can't be one's. */
const IS_KIND = new Set([
  "to",
  "from",
  "kind",
  "list",
  "of",
  "add",
  "added",
  "given",
  "moved",
  "late",
  "due",
  "payment",
]);
const COUNTED = /\b(sum|count|earliest|latest|min|max|first|last)(\(\s*)([a-z][a-z0-9_]*)\b/g;

/**
 * The same definition with other names for some kinds, and maybe for itself. Nobody reads these
 * names. Whoever uses this compiles the result: a name this missed is then one nothing has.
 */
function renamed(
  body: string,
  kinds: ReadonlyMap<string, string>,
  spaces: ReadonlyMap<string, string>,
): string {
  const doc = parseDocument(body);
  const swap = (node: { value: unknown }, names: ReadonlyMap<string, string>) => {
    const next = names.get(String(node.value));
    if (next !== undefined) node.value = next;
  };
  visit(doc, {
    Pair: (_, pair: Pair, path) => {
      const above = path.flatMap((one) => keyOf(one) ?? []);
      const isKind =
        (above.length === 1 && NAMES_KINDS.has(above[0]!)) ||
        (above.length === 2 && above[0] === "roles");
      if (isKind && isScalar(pair.key)) swap(pair.key, kinds);
    },
    Scalar: (at, node, path) => {
      if (at === "key" || typeof node.value !== "string") return;
      const above = path.flatMap((one) => keyOf(one) ?? []);
      const [part, key = ""] = [above[0], above.at(-1)];
      if (part === "space" || part === "holds") return swap(node, spaces);
      if (key === "words" || key === "say") return;
      if (key === "figures") {
        const [, space = "", rest = ""] = /^(\w+)(\..*)$/.exec(node.value) ?? [];
        if (spaces.has(space)) node.value = `${spaces.get(space)!}${rest}`;
        return;
      }
      if (kinds.has(node.value) && (IS_KIND.has(key) || above.at(-2) === "each"))
        return swap(node, kinds);
      if (key === "buttons")
        node.value = node.value.replace(
          /^(add|read) (\w+)$/,
          (_all, verb: string, kind: string) => `${verb} ${kinds.get(kind) ?? kind}`,
        );
      else
        node.value = node.value.replace(
          COUNTED,
          (_all, fn: string, gap: string, kind: string) => `${fn}${gap}${kinds.get(kind) ?? kind}`,
        );
      return;
    },
  });
  return doc.toString({ lineWidth: 0 });
}

type Room = {
  readonly live: ReadonlyArray<Source>;
  readonly whole: Whole;
  /** What the check holds it against: nothing it replaces has a record to lose. */
  readonly against: ReadonlyArray<Source>;
};
const freeName = (name: string, taken: ReadonlySet<string>) => {
  let n = 2;
  while (taken.has(`${name}_${n}`)) n++;
  return `${name}_${n}`;
};

/**
 * A draft over the live company. Where it brings a kind only a sleeping Space has, it takes that
 * one's place when everything else still fits it. When it doesn't, the sleeping one goes by another
 * name from then on, so both can be there.
 */
function withRoom(
  { sources, asleep }: Company,
  draft: { readonly space: string; readonly body: string },
  beside: ReadonlyArray<SpaceDraft>,
  last: ReadonlyMap<string, number>,
): Room {
  const plain = (): Room => ({
    live: sources,
    whole: readWhole(sources, draft, beside, last),
    against: sources,
  });
  const own = Object.keys(readBody(draft.space, draft.body).def?.kinds ?? {});
  const defs = defsOf(sources);
  const over = [...defs.values()].filter(
    (def) =>
      asleep.has(def.space) &&
      (def.space === draft.space
        ? sources.find((one) => one.space === def.space)!.body !== draft.body
        : own.some((kind) => def.kinds[kind] !== undefined)),
  );
  if (over.length === 0) return plain();
  const gone = new Set(over.map((def) => def.space));
  const left = sources.filter((one) => !gone.has(one.space));
  const instead: Room = {
    live: left,
    whole: readWhole(left, draft, beside, last),
    against: over.reduce((all, def) => withoutSpace(all, def.space), sources),
  };
  if (instead.whole.problems.length === 0) return instead;
  const taken = new Set([
    ...own,
    ...last.keys(),
    ...[...defs.values()].flatMap((def) => [def.space, ...Object.keys(def.kinds)]),
  ]);
  const kinds = new Map(
    over.flatMap((def) =>
      Object.keys(def.kinds)
        .filter((kind) => def.space === draft.space || own.includes(kind))
        .map((kind) => [kind, freeName(kind, taken)] as const),
    ),
  );
  const spaces = new Map(
    gone.has(draft.space) ? [[draft.space, freeName(draft.space, taken)] as const] : [],
  );
  const moved = sources.map((source): Source => {
    const def = defs.get(source.space);
    const names = [...Object.keys(def?.kinds ?? {}), ...Object.keys(def?.uses ?? {})];
    if (!names.some((kind) => kinds.has(kind)) && !def?.holds?.some((one) => spaces.has(one)))
      return source;
    const space = spaces.get(source.space) ?? source.space;
    return {
      space,
      version: (last.get(space) ?? 0) + 1,
      body: renamed(source.body, kinds, spaces),
    };
  });
  const apart: Room = {
    live: moved,
    whole: readWhole(moved, draft, beside, last),
    against: moved,
  };
  // With mistakes of its own it fits nowhere yet, so only those are told.
  return apart.whole.problems.length < instead.whole.problems.length ? apart : instead;
}

/** A draft with all that goes live in the same step, and who will be met by anyone afterwards. */
export type Together = Omit<Room, "live"> & {
  readonly beside: ReadonlyArray<SpaceDraft>;
  /** Everyone's from then on, though the company doesn't meet them today: the draft's own first. */
  readonly met: ReadonlyArray<string>;
  /** Live from then on, and met by nobody. */
  readonly asleep: ReadonlySet<string>;
  /** Live Spaces whose text now names a sleeping one's kinds in another way. */
  readonly reworded: ReadonlyArray<string>;
};
/** What went away asleep comes back the same way, with whatever can't be read without it. */
const asleepAway = (all: ReadonlyArray<SpaceDraft>, kept: ReadonlyArray<KeptSpace>) =>
  kept.filter((one) => one.asleep && !one.live && !all.some((had) => had.space === one.space));
const besideOf = (
  company: Company,
  draft: SpaceDraft,
  all: ReadonlyArray<SpaceDraft>,
  kept: ReadonlyArray<KeptSpace>,
) =>
  neededDrafts(company.sources, draft, [
    ...all,
    ...asleepAway(all, kept).map(({ space, version, body }): SpaceDraft => ({
      orgId: draft.orgId,
      space,
      body,
      rev: version,
      by: draft.by,
      at: 0,
      keepBoth: [],
      brought: true,
    })),
  ]);
export function together(
  company: Company,
  draft: SpaceDraft,
  all: ReadonlyArray<SpaceDraft>,
  kept: ReadonlyArray<KeptSpace>,
): Together {
  const beside = besideOf(company, draft, all, kept);
  const back = new Set(asleepAway(all, kept));
  // Waking one changes nothing in it, so it stays the version it is.
  const last = new Map(
    kept.map((one) => [
      one.space,
      back.has(one) || (one.asleep && one.space === draft.space && one.body === draft.body)
        ? one.version - 1
        : one.version,
    ]),
  );
  const { live, ...room } = withRoom(company, draft, beside, last);
  const { sources } = room.whole;
  const isMet = (space: string) =>
    company.sources.some((one) => one.space === space) && !company.asleep.has(space);
  const awake = awakeWith(defsOf(sources), [
    draft.space,
    ...beside.filter((one) => !one.brought && !one.ready?.adding).map((one) => one.space),
    ...sources.flatMap((one) => (isMet(one.space) ? [one.space] : [])),
  ]);
  const has = new Map(company.sources.map((one) => [one.space, one.version]));
  return {
    ...room,
    beside,
    met: [...awake].filter((space) => !isMet(space)),
    asleep: new Set(sources.flatMap((one) => (awake.has(one.space) ? [] : [one.space]))),
    reworded: live.flatMap((one) =>
      has.has(one.space) && has.get(one.space) !== one.version && one.space !== draft.space
        ? [one.space]
        : [],
    ),
  };
}
