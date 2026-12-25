import { AvalonChatId, type AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { chatPeople } from "../files/chatFiles.ts";
import { cutLine, oneLine } from "../text.ts";
import { type NamedKey, plainRefs, QUOTE_MAX } from "./refNames.ts";

/** A line of Avalon's own that quotes an agent's words, and what each reader's copy is written from. */
export interface QuotingLine {
  readonly body: string;
  readonly names: ReadonlyArray<NamedKey>;
}

/**
 * `write` around an agent's words, for the people of this chat. The words are kept as they were
 * asked beside the line (`quote`), so each reader's copy is written again when it is read.
 */
export const quoting = Effect.fn("AvalonQuoting.quoting")(function* (
  orgId: AvalonOrgId,
  chatId: string,
  words: string,
  write: (words: string) => string,
  max = QUOTE_MAX,
) {
  const said = oneLine(words);
  const [plain] = yield* plainRefs(orgId, yield* chatPeople(orgId, AvalonChatId.make(chatId)), [
    said,
  ]);
  const text = cutLine(plain!, max);
  const body = cutLine(write(text), 600);
  if (plain === said) return { body, names: [] } satisfies QuotingLine;
  const at = body.indexOf(text);
  return (
    at < 0
      ? // Cut short inside the words: with no place to write them again, they are left out.
        { body: cutLine(write("a question"), 600), names: [] }
      : { body, names: [{ text, key: said, said, at, quote: true }] }
  ) satisfies QuotingLine;
});
