/**
 * A long list's first `cap` rows, the rest behind one "Show N more" that opens in place and closes
 * from "Show fewer". A list at or under the cap is whole, with no toggle.
 */
export function avalonFold<R>(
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
export interface AvalonFold {
  readonly chars: number;
  readonly lines: number;
  /**
   * The most lines it shows as drawn, wrapped at the width it has, so a folded message is about
   * as tall on a phone as on a computer. `chars` and `lines` only bound what is laid out.
   */
  readonly drawn?: number;
}

/** A card's detail: a few lines under its question. */
export const AVALON_FOLD_DETAIL: AvalonFold = { chars: 600, lines: 8 };
/** A message's words: about a screen of them. */
export const AVALON_FOLD_MESSAGE: AvalonFold = { chars: 3000, lines: 40, drawn: 20 };

/**
 * The start a long text shows folded, ending at a line or a word, or null when it shows whole.
 * Nothing is dropped: Show more shows the rest.
 */
export function avalonFoldStart(text: string, fold: AvalonFold): string | null {
  const lines = text.split("\n");
  if (text.length <= fold.chars && lines.length <= fold.lines) return null;
  const byLines = lines.slice(0, fold.lines).join("\n");
  if (byLines.length <= fold.chars) return byLines.trimEnd();
  const cut = byLines.slice(0, fold.chars);
  const space = cut.search(/\s\S*$/);
  if (space > fold.chars / 2) return cut.slice(0, space).trimEnd();
  return byLines.slice(0, whole(byLines, fold.chars)).trimEnd();
}

// What only ever joins the character before it: a mark, a joiner, a variation selector.
const JOINS_BEFORE = /^(?:\p{M}|\u200d|\ufe0e|\ufe0f)/u;
/** An end at or before `end` that splits no character: no surrogate pair, mark or joined emoji. */
function whole(text: string, end: number): number {
  let at = end;
  while (at > 0 && at < text.length) {
    const unit = text.charCodeAt(at);
    const point = text.codePointAt(at) ?? 0;
    const lowHalf = unit >= 0xdc00 && unit <= 0xdfff;
    const skinTone = point >= 0x1f3fb && point <= 0x1f3ff;
    if (lowHalf || skinTone || JOINS_BEFORE.test(text.slice(at)) || text[at - 1] === "\u200d")
      at -= 1;
    else break;
  }
  return at;
}

/**
 * How a card's words fold: never while it waits for an answer, so everything a person confirms,
 * pays or sends from is in view; once answered or no longer open, as any long detail.
 */
export const avalonCardFold = (waiting: boolean): AvalonFold | null =>
  waiting ? null : AVALON_FOLD_DETAIL;
