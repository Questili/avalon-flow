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
