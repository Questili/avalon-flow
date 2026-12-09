/** What memory is for, written once: `memory_write` carries it and the nightly pass extracts by it. */
export const MEMORY_RULE =
  'Save only what will still matter weeks from now and you could not cheaply find out again: a lasting fact about the company, a client, a person or a project; how the owner wants things done; a decision with its reason; a promise made to or by someone, with its date as due. One item holds one thing, in a few sentences. Something to do later today, a follow-up minutes or hours away ("get back to them after the pause"), or a promise due in under a day is a reminder: kin_defer. A promise further out is an item, plus a reminder only if you must act on the day. Where work stands, progress and what you are waiting for are not memory (kin_journal takes what nothing else records), and neither is anything you can read again where it lives (a repo, a PR, a check, your access), small talk or a one-off request.';

/** Most characters a dream edit quote holds (`dreaming/edits.ts`, `dreaming/checkDream.ts`). */
export const QUOTE_MAX = 400;
/** Fewer folded characters than this match almost any message, unless they are all of it. */
const QUOTE_MIN = 12;
export const QUOTE_TOO_LONG = `a quote is at most ${QUOTE_MAX} characters; quote only the words that say it`;
export const QUOTE_NO_WORDS =
  "that event has no words to quote; cite the person's own message that says it";
export const QUOTE_NOT_SAID = "that quote isn't in the message; quote it exactly or don't save it";
export const QUOTE_TOO_SHORT =
  "that quote is too short to show where this came from; quote the words that say it";
export const QUOTE_MISSING = `this says what someone said, so pass quote: their exact words from that message that say it, at most ${QUOTE_MAX} characters; quote it exactly or don't save it`;

/** Case, Unicode forms, curly quotes and runs of whitespace never decide whether words match. */
const fold = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’‚‛′`´]/g, "'")
    .replace(/[“”„‟″«»]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
const bare = (text: string) => text.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

/**
 * Why a nightly dream's `quote` does not show the cited material said it; undefined when it is
 * that material's own words. Not applied to agent `memory_write` calls.
 */
export const quoteRefusal = (quote: string, said: string | undefined): string | undefined => {
  if (quote.length > QUOTE_MAX) return QUOTE_TOO_LONG;
  if (said === undefined) return QUOTE_NO_WORDS;
  const words = fold(quote);
  const message = fold(said);
  if (words === "" || !message.includes(words)) return QUOTE_NOT_SAID;
  if (words.length < QUOTE_MIN && bare(words) !== bare(message)) return QUOTE_TOO_SHORT;
  return undefined;
};
