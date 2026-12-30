import { isCalendarDay } from "@t3tools/contracts/avalonMoney";
import { AVALON_MARKDOWN_LINK } from "@t3tools/contracts/avalonPage";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";

const FENCED = /^\s{0,3}(```|~~~)[^\n]*\n[\s\S]*?(?:^\s{0,3}\1[^\n]*$|(?![\s\S]))/gm;
const INLINE_CODE = /(?<!`)(`+)(?!`)[^\n]*?(?<!`)\1(?!`)/g;
// A block indented four spaces after a blank line, a heading or a rule is drawn as code, where a
// link shows as raw text. The heading or rule above it is not part of it.
const INDENTED_CODE =
  /(?:^|\n[ \t]*\n|(?<=(?:^|\n) {0,3}(?:#{1,6}(?:[ \t][^\n]*)?|(?:[-*_][ \t]*){3,}))\n)(?: {4}|\t)[^\n]*(?:\n(?:(?: {4}|\t)[^\n]*|[ \t]*(?=\n(?: {4}|\t))))*/g;
const BARE_URL = /<?https?:\/\/(?:[^\s<>()]|\([^\s<>()]*\))+>?/g;
const HTML_TAG = /<[a-z][^<>\n]*>/gi;
const LINK_TARGET = /^ {0,3}\[[^[\]\n]+\]:[^\n]*$/gm;
/** What follows a day in a file's name of several words: "2026-12-22 final v2.pdf". */
const IN_FILE_NAME =
  /^ +(?:[\p{L}\p{N}_-]+ +){0,5}[\p{L}\p{N}_-]+\.(?:pdf|csv|tsv|xlsx?|docx?|pptx?|txt|md|html?|json|xml|zip|png|jpe?g|gif|webp|heic|svg|eml|ics|mp4|mov)(?![\p{L}\p{N}])/iu;
/** Ends just before a day that is part of a record's number: "INV 2026-12-22". */
const NUMBER_PREFIX = /(?<![\p{L}\p{N}])\p{Lu}{2,4}[ \u00a0]$/u;

/** Where a text holds code, a link or an address: words nothing may be written into. */
export const avalonShutParts = (text: string) =>
  [FENCED, INDENTED_CODE, INLINE_CODE, AVALON_MARKDOWN_LINK, BARE_URL].flatMap((pattern) =>
    [...text.matchAll(pattern)].map((match) => ({
      at: match.index,
      end: match.index + match[0].length,
    })),
  );

// Alone among its neighbours, so a file's name, a path, a key or a range of numbers stays whole.
const ISO =
  /(?<![\p{L}\p{N}_./\\:=@#+-])(\d{4}-\d\d-\d\d)(?:[T ]((?:[01]\d|2[0-3]):[0-5]\d)(?::[0-5]\d(?:\.\d+)?)?)?(?![\p{L}\p{N}_/\\=@+-]|[.:]\d|\.\p{L})/gu;

/** An agent copies days as its data has them, "2023-12-27"; a reader sees their own way of writing one. */
export function avalonDatesAsRead(text: string, locale?: string): string {
  if (!/\d{4}-\d\d-\d\d/.test(text)) return text;
  const shut = [
    ...avalonShutParts(text),
    ...[HTML_TAG, LINK_TARGET].flatMap((pattern) =>
      [...text.matchAll(pattern)].map((one) => ({ at: one.index, end: one.index + one[0].length })),
    ),
  ];
  return text.replace(ISO, (written, day: string, time: string | undefined, at: number) => {
    if (!isCalendarDay(day) || shut.some((one) => at < one.end && at + written.length > one.at))
      return written;
    if (time === undefined && NUMBER_PREFIX.test(text.slice(Math.max(0, at - 6), at)))
      return written;
    const after = at + written.length;
    if (IN_FILE_NAME.test(text.slice(after, after + 200))) return written;
    return formatAvalonWhen(
      Date.parse(`${day}T${time ?? "00:00"}Z`),
      time === undefined ? "dateYear" : "dateTimeYear",
      { zone: "UTC", locale },
    );
  });
}
