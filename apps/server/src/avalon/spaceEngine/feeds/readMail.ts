import type { AvalonEngineFeedPart, AvalonEngineFeedRead } from "@t3tools/contracts";

export type FeedMail = Readonly<Record<AvalonEngineFeedPart, string>> & {
  /** When it came, to the last figure: mails of one minute keep their order. */
  readonly came?: string;
  /** Names it in whichever mailbox it is. */
  readonly id?: string;
};
export type Found = { readonly value: string } | { readonly say: string };

const quoted = (text: string) => `“${text}”`;
const PART: Readonly<Record<AvalonEngineFeedPart, string>> = {
  subject: "the subject",
  text: "the mail",
  sender: "the sender's name",
  address: "the sender's address",
  received: "the date it came",
};

/** The words as typed, in any spacing, as part of a pattern. */
export const spaced = (words: string) =>
  words
    .trim()
    .split(/\s+/u)
    .map((word) => word.replace(/[\\^$.*+?()[\]{}|/]/gu, "\\$&"))
    .join("\\s+");
/** The words as typed, in any case and spacing, never inside a longer word. */
const phrase = (words: string) => {
  const edge = (char: string | undefined, at: string) =>
    char !== undefined && /[\p{L}\p{N}]/u.test(char) ? at : "";
  const typed = words.trim();
  return new RegExp(
    `${edge(typed.at(0), "(?<![\\p{L}\\p{N}])")}${spaced(words)}${edge(typed.at(-1), "(?![\\p{L}\\p{N}])")}`,
    "giu",
  );
};

export const tidy = (text: string) => text.replace(/[^\S\n]+/gu, " ").trim();

/** Every different value there, up to the second: two are already one too many, and a mail can be long. */
const between = (text: string, after: string | undefined, before: string | undefined) => {
  const values = new Set<string>();
  for (const hit of text.matchAll(phrase(after ?? before!))) {
    let value: string;
    if (after === undefined)
      value = text.slice(text.lastIndexOf("\n", hit.index - 1) + 1, hit.index);
    else {
      // A table's cells come one per line, so the value can stand on the next one.
      const rest = text.slice(hit.index + hit[0].length).replace(/^[\s:]+/u, "");
      const end = before === undefined ? rest.search(/\n|$/u) : phrase(before).exec(rest)?.index;
      // What isn't in the rest of the mail isn't further on either.
      if (end === undefined) break;
      value = rest.slice(0, end);
    }
    const said = tidy(value);
    if (said !== "") values.add(said);
    if (values.size > 1) break;
  }
  return [...values];
};

/** What one field reads from this mail, or why it can't: two different answers are never a guess. */
export const readField = (mail: FeedMail, read: AvalonEngineFeedRead): Found => {
  if (read._tag === "always") return { value: read.value };
  const text = mail[read.part];
  if (read._tag === "words") {
    const means = new Set(
      read.pick.filter(({ has }) => phrase(has).test(text)).map((one) => one.means),
    );
    if (means.size === 1) return { value: [...means][0]! };
    const all = read.pick.map(({ has }) => quoted(has)).join(", ");
    return {
      say:
        means.size === 0
          ? `None of ${all} is in ${PART[read.part]}.`
          : `More than one of ${all} is in ${PART[read.part]}.`,
    };
  }
  const { after, before } = read;
  if (after === undefined && before === undefined) return { value: text.trim() };
  const values = between(text, after, before);
  if (values.length === 1) return { value: values[0]! };
  const where = [
    ...(after === undefined ? [] : [`after ${quoted(after)}`]),
    ...(before === undefined ? [] : [`before ${quoted(before)}`]),
  ].join(" and ");
  return {
    say:
      values.length === 0
        ? `Nothing stands ${where} in ${PART[read.part]}.`
        : `Different words stand ${where} in ${PART[read.part]}: ${values.map(quoted).join(", ")}.`,
  };
};

/** Mail as a table of one row, so it is read by the same rules as an imported file. */
export const mailAsTable = (cells: ReadonlyArray<readonly [string, string]>) => {
  const line = (values: ReadonlyArray<string>) =>
    values.map((value) => `"${value.replaceAll('"', '""')}"`).join(",");
  return `${line(cells.map(([field]) => field))}\n${line(cells.map(([, value]) => value))}\n`;
};
