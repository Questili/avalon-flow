/** What memory is for, written once: `memory_write` carries it and the nightly pass extracts by it. */
export const MEMORY_RULE =
  'Save only what will still matter weeks from now and you could not cheaply find out again: a lasting fact about the company, a client, a person or a project; how the owner wants things done; a decision with its reason; a promise made to or by someone, with its date as due. One item holds one thing, in a few sentences. Something to do later today, a follow-up or reminder minutes or hours away ("remind me in two hours", "get back to them after the pause"), or a promise due in under a day belongs in avalon_defer rather than a memory commitment (memory items never fire reminders). A promise further out is an item, plus a reminder only if you must act on the day. Where work stands, progress and what you are waiting for are not memory (avalon_journal takes what nothing else records), and neither is anything you can read again where it lives (a repo, a PR, a check, your access), small talk or a one-off request.';

/** Fewer folded characters than this match almost any message, unless they are all of it. */
const QUOTE_MIN = 12;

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
 * Whether `quote` is the cited message's own words (at least `QUOTE_MIN` folded characters, or
 * the entire message). Used to decide attribution, never to refuse a write.
 */
export const quoteMatches = (quote: string | undefined, said: string | undefined): boolean => {
  if (quote === undefined || said === undefined) return false;
  const words = fold(quote);
  const message = fold(said);
  if (words === "" || !message.includes(words)) return false;
  return words.length >= QUOTE_MIN || bare(words) === bare(message);
};
