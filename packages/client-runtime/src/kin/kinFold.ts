/**
 * A long list's first `cap` rows, the rest behind one "Show N more" that opens in place and closes
 * from "Show fewer". A list at or under the cap is whole, with no toggle.
 */
export function kinFold<R>(
  rows: ReadonlyArray<R>,
  cap: number,
  open: boolean,
  words: { readonly more: (count: number) => string; readonly fewer: string },
): { readonly rows: ReadonlyArray<R>; readonly toggle: string | null } {
  if (rows.length <= cap) return { rows, toggle: null };
  return open
    ? { rows, toggle: words.fewer }
    : { rows: rows.slice(0, cap), toggle: words.more(rows.length - cap) };
}

/** How much of a long text shows before Show more: at most this many characters or lines. */
export interface KinFold {
  readonly chars: number;
  readonly lines: number;
}

/** A card's detail: a few lines under its question. */
export const KIN_FOLD_DETAIL: KinFold = { chars: 600, lines: 8 };
/** A message's words: about a screen of them. */
export const KIN_FOLD_MESSAGE: KinFold = { chars: 3000, lines: 40 };

/**
 * The start a long text shows folded, ending at a line or a word, or null when it shows whole.
 * Nothing is dropped: Show more shows the rest.
 */
export function kinFoldStart(text: string, fold: KinFold): string | null {
  const lines = text.split("\n");
  if (text.length <= fold.chars && lines.length <= fold.lines) return null;
  const byLines = lines.slice(0, fold.lines).join("\n");
  if (byLines.length <= fold.chars) return byLines.trimEnd();
  const cut = byLines.slice(0, fold.chars);
  const space = cut.search(/\s\S*$/);
  return (space > fold.chars / 2 ? cut.slice(0, space) : cut).trimEnd();
}
