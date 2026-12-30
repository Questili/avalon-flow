import { AVALON_MARKDOWN_LINK } from "@t3tools/contracts/avalonPage";

/** One way a member can be named with `@`: their display name, or a person's handle. */
export interface AvalonMentionName<Id extends string = string> {
  readonly memberId: Id;
  readonly name: string;
}

export interface AvalonMentionSpan<Id extends string = string> {
  readonly at: number;
  readonly end: number;
  readonly memberIds: ReadonlyArray<Id>;
}

const WORD_CHAR = /[\p{L}\p{M}\p{N}_]/u;
/** What may not follow part of a name: `@rhea-marie`, `@rhea.com`, `@types/node`. */
const RUNS_ON = /^(?:[\p{L}\p{M}\p{N}_]|[-./@][\p{L}\p{N}_])/u;
const FENCED = /^\s{0,3}(```|~~~)[^\n]*\n[\s\S]*?(?:^\s{0,3}\1[^\n]*$|(?![\s\S]))/gm;
const INLINE_CODE = /(?<!`)(`+)(?!`)[^\n]*?(?<!`)\1(?!`)/g;
const BARE_URL = /<?https?:\/\/[^\s<>()]+>?/g;
/** The start of a web address written without `https://`, up to an `@` in it. */
const WEB_PATH = /[\p{L}\p{N}]\.\p{L}{2,}\/\S*$/u;
const QUOTED = /^[ \t]{0,3}>[^\n]*$/gm;
const blank = (match: string) => " ".repeat(match.length);
/** Lower case at the same length: `İ` alone would grow and shift every place after it. */
const lowered = (text: string) => text.replaceAll("İ", "i").toLowerCase();

/** The text a link may sit in: no code, no link someone already wrote, no web address. */
export const linkableText = (body: string) =>
  body
    .replace(FENCED, blank)
    .replace(INLINE_CODE, blank)
    .replace(AVALON_MARKDOWN_LINK, blank)
    .replace(BARE_URL, blank);

/** How a text names a thing by Avalon's own id: a file, a short key, a record, or an id from before Spaces. */
export type AvalonRefForm = "file" | "key" | "record" | "old";
export interface AvalonRefToken {
  readonly at: number;
  readonly end: number;
  readonly token: string;
  readonly form: AvalonRefForm;
}

// The shapes Avalon makes: a file's ten random digits, and an old id's 24 hex ones. `F-150` and
// `rec_schedule` are only words.
const REF =
  /(?<![\p{L}\p{N}_:@-])(?:(?<file>F-[1-9]\d{9})(?![\p{L}\p{N}_]|-\d|[.:][\p{L}\p{N}])|(?<key>[A-Z][A-Z0-9]{0,7}-[1-9]\d{0,8})(?![\p{L}\p{N}_-]|[.:][\p{L}\p{N}]|\/\d)|(?<old>rec_[0-9a-f]{24})(?![\p{L}\p{N}_])|(?<record>[a-z][a-z0-9_]*:[1-9]\d*)(?![\p{L}\p{N}_]|-\d|:[\p{L}\p{N}]))/gu;
/** Ids listed with a slash between them, `W-1/W-2`: no path. */
const LISTED =
  /(?:F-[1-9]\d{9}|[A-Z][A-Z0-9]{0,7}-[1-9]\d{0,8}|rec_[0-9a-f]{24}|[a-z][a-z0-9_]*:[1-9]\d*)\//gu;
const ADDRESS =
  /^(?:[a-z][a-z0-9+.-]*:\/\/|localhost(?::\d+)?[/?#]|\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?[/?#]|(?:\.{1,2}|~|[a-z]:)?[\\/])|[\p{L}\p{N}-]\.\p{L}{2,}(?::\d+)?[/?#]/iu;
/** Whether what is written up to here, without a space, is a web address or a path. */
const inAddress = (text: string, at: number, form: AvalonRefForm) => {
  const run = /[^\s"'“”<>()[\]]*$/u.exec(text.slice(Math.max(0, at - 300), at))![0];
  if (run === "" || ADDRESS.test(run)) return run !== "";
  const slashes = run.replace(LISTED, "").match(/[\\/]/g)?.length ?? 0;
  return slashes >= (form === "key" ? 1 : 2);
};
/** What is numbered by a letter with no record to it: `Vitamin D-3`, `Form W-9`, `Gate D-5`. */
const NUMBERED = String.raw`(?:vitamin|form|gate|block|flat|unit|room|suite|apt|lot|plot|wing|tower|floor|bay|dock|aisle|row|seat|zone|section|grade|level|tier|class|model|type|series)s?\.?`;
const NUMBERED_BEFORE = new RegExp(String.raw`(?<![\p{L}\p{N}])${NUMBERED}\s+$`, "iu");
/** `Vitamin D-3` and `Form W-9`, by the words around them. */
const inProse = (text: string, at: number, end: number) =>
  NUMBERED_BEFORE.test(text.slice(Math.max(0, at - 20), at)) ||
  /^\s+forms?(?![\p{L}\p{N}])/iu.test(text.slice(end, end + 10));

/**
 * Every id or key in a text, in order, outside code, links, addresses and paths: the one finder for
 * `tasks:12`, `W-3`, `rec_…` and `F-…`. A key's shape alone proves nothing: `COVID-19` is found too.
 */
export const avalonRefsIn = (body: string): ReadonlyArray<AvalonRefToken> => {
  const text = linkableText(body);
  return [...text.matchAll(REF)].flatMap((match) => {
    const at = match.index;
    const end = at + match[0].length;
    const form = (["file", "key", "old", "record"] as const).find(
      (one) => match.groups![one] !== undefined,
    )!;
    return inAddress(text, at, form) ||
      (form === "key" && match[0][1] === "-" && inProse(text, at, end))
      ? []
      : [{ at, end, token: match[0], form }];
  });
};

export const AVALON_LABEL_MAX = 40;
/** A title as a link reads: one line, cut at a word to `AVALON_LABEL_MAX` characters. */
export const avalonShortLabel = (title: string) => {
  const line = title.replace(/\s+/g, " ").trim();
  if (line.length <= AVALON_LABEL_MAX) return line;
  const room = line.slice(0, AVALON_LABEL_MAX);
  const word = room.lastIndexOf(" ");
  // A first word this long is cut inside, never through a surrogate pair.
  const cut = word >= AVALON_LABEL_MAX / 2 ? room.slice(0, word) : room.slice(0, -1);
  return `${cut.replace(/[\s,;:.–—-]+$|[\uD800-\uDBFF]$/u, "")}…`;
};

/** Where `name`, or as many of its first words as are there, ends from `at`; null without one. */
const beginsAt = (text: string, at: number, name: string) => {
  let end = at;
  let words = 0;
  for (const word of lowered(name.trim()).split(/\s+/)) {
    const from = words === 0 ? at : end + (/^[ \t]+/.exec(text.slice(end))?.[0].length ?? 0);
    if (word === "" || (words > 0 && from === end) || !text.startsWith(word, from)) break;
    if (RUNS_ON.test(text.slice(from + word.length, from + word.length + 3))) break;
    end = from + word.length;
    words += 1;
  }
  return words === 0 ? null : { end, words };
};

/**
 * Who `body` names with `@`, by the one rule host and apps share: whole names first, the longest
 * at any place, case-insensitively, at word edges, outside code, quotes, links and web addresses.
 * A whole name several members share names all of them. The first words of a name count when they
 * fit one member besides the `writer`; those that fit more name nobody and are `unclear`.
 */
export function avalonMentionsIn<Id extends string>(
  body: string,
  names: ReadonlyArray<AvalonMentionName<Id>>,
  writer?: Id,
): {
  readonly spans: ReadonlyArray<AvalonMentionSpan<Id>>;
  readonly unclear: ReadonlyArray<AvalonMentionSpan<Id>>;
} {
  if (!body.includes("@") || names.length === 0) return { spans: [], unclear: [] };
  const text = linkableText(body).replace(QUOTED, blank);
  const lower = lowered(text);
  const byName = new Map<string, Array<Id>>();
  for (const { memberId, name } of names) {
    const key = lowered(name.trim());
    if (key === "") continue;
    const group = byName.get(key);
    if (group === undefined) byName.set(key, [memberId]);
    else if (!group.includes(memberId)) group.push(memberId);
  }
  const groups = [...byName.entries()].sort(
    ([a], [b]) => b.length - a.length || a.localeCompare(b),
  );
  const spans: Array<AvalonMentionSpan<Id>> = [];
  const free = (at: number, end: number) =>
    (at === 0 || !WORD_CHAR.test(text[at - 1]!)) &&
    !WEB_PATH.test(text.slice(Math.max(0, at - 200), at)) &&
    spans.every((span) => end <= span.at || at >= span.end);
  for (const [name, memberIds] of groups) {
    const needle = `@${name}`;
    for (let at = lower.indexOf(needle); at !== -1; at = lower.indexOf(needle, at + 1)) {
      const end = at + needle.length;
      if (!free(at, end) || (end < text.length && WORD_CHAR.test(text[end]!))) continue;
      spans.push({ at, end, memberIds });
    }
  }
  const unclear: Array<AvalonMentionSpan<Id>> = [];
  for (let at = lower.indexOf("@"); at !== -1; at = lower.indexOf("@", at + 1)) {
    if (!free(at, at + 1)) continue;
    let best: { words: number; end: number; memberIds: Set<Id> } | undefined;
    for (const [name, memberIds] of groups) {
      const others = memberIds.filter((id) => id !== writer);
      const fits = others.length === 0 ? null : beginsAt(lower, at + 1, name);
      if (fits === null || (best !== undefined && fits.words < best.words)) continue;
      if (best === undefined || fits.words > best.words)
        best = { ...fits, memberIds: new Set(others) };
      else for (const id of others) best.memberIds.add(id);
    }
    if (best === undefined) continue;
    const span = { at, end: best.end, memberIds: [...best.memberIds] };
    (span.memberIds.length === 1 ? spans : unclear).push(span);
  }
  return { spans: spans.sort((a, b) => a.at - b.at), unclear };
}
