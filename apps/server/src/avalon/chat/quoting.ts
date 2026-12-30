import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";

import { cutLine, oneLine } from "../text.ts";
import { type NamedKey, QUOTE_MAX, refsForNobody } from "./refNames.ts";

/** A line of Avalon's own that quotes an agent's words, and what each reader's copy is written from. */
export interface QuotingLine {
  readonly body: string;
  readonly names: ReadonlyArray<NamedKey>;
}

/** Stands for the quoted words while the line around them is written; no text holds it. */
const HERE = "\u{F0000}";

/**
 * `write` around an agent's words, which name nothing in the stored line. They are kept as they were
 * asked beside it (`quote`), so each reader's copy is written when it is read.
 */
export const quoting = Effect.fn("AvalonQuoting.quoting")(function* (
  orgId: AvalonOrgId,
  words: string,
  write: (words: string) => string,
  max = QUOTE_MAX,
) {
  const said = oneLine(words);
  const plain = yield* refsForNobody(orgId, said);
  const text = cutLine(plain, max);
  const body = cutLine(write(text), 600);
  if (plain === said) return { body, names: [] } satisfies QuotingLine;
  // Where `write` puts them, whatever a name before them says.
  const at = oneLine(write(HERE)).indexOf(HERE);
  return (
    at < 0 || body.slice(at, at + text.length) !== text
      ? // Cut short inside the words: with no place to write them again, they are left out.
        { body: cutLine(write("a question"), 600), names: [] }
      : { body, names: [{ text, key: said, said, at, quote: true }] }
  ) satisfies QuotingLine;
});
