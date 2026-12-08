/** A segment's label shrinks from the footnote size to the caption size (12 of 14), no smaller. */
export const SEGMENT_LABEL_FLOOR = 12 / 14;

/** Each segment's side padding (px-2 at rem 14) and the track's own inset. */
const SEGMENT_PADDING = 14;
const TRACK_INSET = 6;

/** A label's rough width in ems: about half an em a letter, a whole em for CJK. */
const labelEms = (label: string) =>
  [...label].reduce((sum, char) => sum + ((char.codePointAt(0) ?? 0) >= 0x2e80 ? 1 : 0.56), 0);

/**
 * The segments in rows: one row while every label fits at the floor size, else two rows, the
 * first holding the extra one. `fontSize` is the label's size as drawn, before it shrinks.
 */
export function segmentRows<Option extends { readonly label: string }>(
  options: ReadonlyArray<Option>,
  width: number,
  fontSize: number,
): ReadonlyArray<ReadonlyArray<Option>> {
  const fits = (perRow: number) =>
    options.every(
      (option) =>
        labelEms(option.label) * fontSize * SEGMENT_LABEL_FLOOR <=
        (width - TRACK_INSET) / perRow - SEGMENT_PADDING,
    );
  if (width <= 0 || options.length < 2 || fits(options.length)) return [options];
  const half = Math.ceil(options.length / 2);
  return [options.slice(0, half), options.slice(half)];
}

/**
 * How much a row's labels shrink: 1 while the widest fits its segment at full size, else just
 * enough to fit, never below the floor. Before the control is laid out it draws at full size.
 */
export function segmentLabelScale(
  row: ReadonlyArray<{ readonly label: string }>,
  width: number,
  fontSize: number,
): number {
  if (width <= 0 || row.length === 0) return 1;
  const room = (width - TRACK_INSET) / row.length - SEGMENT_PADDING;
  const widest = Math.max(...row.map((option) => labelEms(option.label)));
  return Math.max(SEGMENT_LABEL_FLOOR, Math.min(1, room / (widest * fontSize)));
}

/** Room above and below a segment, so it reaches a full touch target (48 Android, 44 iOS). */
export const segmentSlop = (os: string, minHeight: number) =>
  Math.max(0, ((os === "android" ? 48 : 44) - minHeight) / 2) + 3;
