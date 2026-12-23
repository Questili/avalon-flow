import type { Def, KindDef } from "../lang.ts";
import { problem, treeOf, type ProblemLine } from "./body.ts";
import type { Say } from "./card.ts";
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

type Drafted = {
  readonly draft: Def;
  readonly was: Def | undefined;
  readonly others: ReadonlyMap<string, Def>;
  /** Kinds said to be something else after all. The card then says so, and an owner's tap decides. */
  readonly keepBoth: ReadonlyArray<string>;
};
/** New kinds that look like ones the company has: the same name, or the same facts about the same thing. */
function* seconds({ draft, was, others }: Omit<Drafted, "keepBoth">) {
  for (const [id, kind] of Object.entries(draft.kinds)) {
    if (was?.kinds[id] !== undefined) continue;
    const names = namesOf(kind, id);
    for (const [, other] of others)
      for (const [theirId, theirs] of Object.entries(other.kinds)) {
        // The same id is refused by the join itself, in its own words.
        if (theirId === id || belongsTo(kind) !== belongsTo(theirs)) continue;
        const sameName = [...namesOf(theirs, theirId)].some((one) => names.has(one));
        if (sameName || alike(kind, theirs)) yield { id, kind, other, theirId, theirs };
      }
  }
}
export const secondKinds = ({ keepBoth, ...input }: Drafted): ReadonlyArray<ProblemLine> =>
  [...seconds(input)].flatMap(({ id, kind, other, theirId, theirs }) => {
    if (keepBoth.includes(id)) return [];
    const have = new Set(Object.keys(theirs.fields));
    const extra = Object.keys(kind.fields).filter((field) => !have.has(field));
    return [
      problem(
        `kinds.${id}`,
        `${capital(manyOf(other, theirId))} are already kept in the Space ${other.name} (kind ${theirId}). Link to them instead of making ${id}. If ${id} really are something else, send space_draft with "keep": ["${id}"]: the card tells the owner there will be both, and their tap decides.`,
        [
          `clear kinds.${id}, and link with {type: link, to: ${theirId}}`,
          ...(extra.length
            ? [`uses: {${theirId}: {fields: {${extra.map((one) => `${one}: {...}`).join(", ")}}}}`]
            : []),
        ],
      ),
    ];
  });
/** What an owner is told before the tap that keeps both. */
export const keptBeside = ({ keepBoth, ...input }: Drafted): ReadonlyArray<Say> =>
  [...seconds(input)]
    .flatMap(({ id, other, theirId }) =>
      keepBoth.includes(id)
        ? [
            `Keeps ${manyOf(input.draft, id)} apart from the ${manyOf(other, theirId)} in ${other.name}.`,
          ]
        : [],
    )
    .map((long) => ({ long, short: long }));
