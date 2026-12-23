import type { Def, KindDef } from "../lang.ts";
import { problem, treeOf, type ProblemLine } from "./body.ts";
import { capital, manyOf } from "./words.ts";

const SHARED_FIELDS = 3;
const ALIKE = 0.6;

const plain = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "")
    .replace(/(?:es|s)$/, "");
const namesOf = (kind: KindDef, id: string): ReadonlySet<string> =>
  new Set(
    [id, ...Object.values(treeOf(treeOf(kind).words)).filter((one) => typeof one === "string")]
      .map((one) => plain(String(one)))
      .filter((one) => one.length > 2),
  );
/** What a record can't be without: two kinds that must belong to different things are different. */
const belongsTo = (kind: KindDef) =>
  Object.values(kind.fields)
    .filter((field) => field.type === "link" && (field.need || field.part))
    .map((field) => field.to)
    .sort()
    .join(",");
/** What sets a kind apart: nearly everything has notes and someone looking after it. */
const fieldsOf = (kind: KindDef) =>
  new Set(
    Object.entries(kind.fields)
      .filter(([, field]) => field.type !== "person" && !field.long)
      .map(([name, field]) => `${plain(name)}:${field.type}`),
  );

const alike = (a: KindDef, b: KindDef) => {
  const mine = fieldsOf(a);
  const theirs = fieldsOf(b);
  const shared = [...mine].filter((one) => theirs.has(one)).length;
  return shared >= SHARED_FIELDS && shared / Math.min(mine.size, theirs.size) >= ALIKE;
};

/**
 * New kinds that are really ones the company has: the same name, or the same facts about the same
 * thing. Only a person's `keepBoth` lets one through.
 */
export function secondKinds(input: {
  readonly draft: Def;
  readonly was: Def | undefined;
  readonly others: ReadonlyMap<string, Def>;
  readonly keepBoth: ReadonlyArray<string>;
}): ReadonlyArray<ProblemLine> {
  const out: ProblemLine[] = [];
  for (const [id, kind] of Object.entries(input.draft.kinds)) {
    if (input.was?.kinds[id] !== undefined || input.keepBoth.includes(id)) continue;
    const names = namesOf(kind, id);
    for (const [, other] of input.others)
      for (const [theirId, theirs] of Object.entries(other.kinds)) {
        // The same id is refused by the join itself, in its own words.
        if (theirId === id || belongsTo(kind) !== belongsTo(theirs)) continue;
        const sameName = [...namesOf(theirs, theirId)].some((one) => names.has(one));
        if (!sameName && !alike(kind, theirs)) continue;
        const have = new Set(Object.keys(theirs.fields));
        const extra = Object.keys(kind.fields).filter((field) => !have.has(field));
        out.push(
          problem(
            `kinds.${id}`,
            `${capital(manyOf(other, theirId))} are already kept in the Space ${other.name} (kind ${theirId}). Link to them instead of making ${id}. Only a person can choose to keep both, from the draft in the app.`,
            [
              `clear kinds.${id}, and link with {type: link, to: ${theirId}}`,
              ...(extra.length
                ? [
                    `uses: {${theirId}: {fields: {${extra.map((one) => `${one}: {...}`).join(", ")}}}}`,
                  ]
                : []),
            ],
          ),
        );
      }
  }
  return out;
}
