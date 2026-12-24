export const typedName = (text: string) => text.trim().toLowerCase();

export const spacedName = (text: string) => text.toLowerCase().replace(/\s+/g, " ");

/** A name as a person types it: case, spacing and punctuation don't count. */
export const fold = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

// Kept between calls: a name is compared with tens of thousands of others.
const ROWS: [Array<number>, Array<number>] = [[], []];
/** How many letters differ, or more than `most` as soon as that is sure: no reader asks how far. */
const distance = (a: string, b: string, most: number) => {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let [previous, current] = ROWS;
  for (let j = 0; j <= b.length; j += 1) previous[j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    // Further from the middle than `most` it has cost more than that already.
    const from = Math.max(1, i - most);
    const to = Math.min(b.length, i + most);
    current[from - 1] = from === 1 ? i : most + 1;
    if (to < b.length) current[to + 1] = most + 1;
    let least = current[from - 1]!;
    for (let j = from; j <= to; j += 1) {
      const here = Math.min(
        previous[j]! + 1,
        current[j - 1]! + 1,
        previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      current[j] = here;
      if (here < least) least = here;
    }
    if (least > most) return most + 1;
    [previous, current] = [current, previous];
  }
  return previous[b.length]!;
};

/** Typos allowed for a name this long: one per five letters; none in under three letters. */
const slack = (text: string) => (text.length < 3 ? 0 : Math.max(1, Math.floor(text.length / 5)));

const NEAREST = 3;

export type NameMatch<T> =
  | { readonly _tag: "found"; readonly item: T }
  | { readonly _tag: "ambiguous"; readonly items: ReadonlyArray<T> }
  | { readonly _tag: "none"; readonly nearest: ReadonlyArray<T> };

/**
 * The one candidate a typed name means: its key, its exact name as stored, or the one name that
 * answers to it (the same name in any case or spacing, a start of it, "Lumen Grove" for Lumen
 * Grove Clinics), else a unique close spelling. When others also answer to it, by any of those or
 * as a whole word of their name, the several it could be; otherwise the nearest names to offer.
 */
export const matchName = <
  T extends {
    readonly key?: string | null;
    readonly name: string;
    /** `fold` of its name, from whoever compares many names with the same ones. */
    readonly folded?: string;
  },
>(
  typed: string,
  candidates: ReadonlyArray<T>,
  mode: "fuzzy" | "wordPrefix" = "fuzzy",
): NameMatch<T> => {
  const wanted = fold(typed);
  const byKey = candidates.filter(
    (one) => one.key != null && one.key.toUpperCase() === typed.trim().toUpperCase(),
  );
  if (byKey.length === 1) return { _tag: "found", item: byKey[0]! };
  if (wanted === "") return { _tag: "none", nearest: [] };
  const exact = candidates.filter((one) => one.name.trim() === typed.trim());
  if (exact.length === 1) return { _tag: "found", item: exact[0]! };
  const folded = candidates.map((one) => ({ one, name: one.folded ?? fold(one.name) }));
  if (mode === "wordPrefix") {
    const matches = folded
      .filter(({ name }) => name.startsWith(wanted) || name.includes(" " + wanted))
      .map(({ one }) => one);
    if (!matches.length) return { _tag: "none", nearest: [] };
    return matches.length === 1
      ? { _tag: "found", item: matches[0]! }
      : { _tag: "ambiguous", items: matches };
  }
  const same = folded.filter(({ name }) => name === wanted);
  const starts = folded.filter(({ name }) => name !== wanted && name.startsWith(wanted));
  const pool = [...same, ...starts];
  if (pool.length > 0) {
    const words = folded.filter(
      (entry) => !pool.includes(entry) && ` ${entry.name} `.includes(` ${wanted} `),
    );
    const all = [...pool, ...words].map(({ one }) => one);
    return all.length === 1 ? { _tag: "found", item: all[0]! } : { _tag: "ambiguous", items: all };
  }
  const typos = slack(wanted);
  const close = folded
    .filter(
      ({ name }) =>
        distance(name, wanted, typos) <= typos ||
        distance(name.slice(0, wanted.length), wanted, typos) <= typos,
    )
    .map(({ one }) => one);
  if (close.length === 1) return { _tag: "found", item: close[0]! };
  if (close.length > 1) return { _tag: "ambiguous", items: close };
  // Only someone who is asked which one they meant looks at these, and they cost the most to find.
  let nearest: ReadonlyArray<T> | undefined;
  return {
    _tag: "none",
    get nearest() {
      const far = Math.max(3, Math.ceil(wanted.length / 2));
      return (nearest ??= folded
        .map(({ one, name }) => ({
          one,
          score: distance(name.slice(0, wanted.length + 3), wanted, far),
        }))
        .filter(({ score }) => score <= far)
        .toSorted((a, b) => a.score - b.score)
        .slice(0, NEAREST)
        .map(({ one }) => one));
    },
  };
};
