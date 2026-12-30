import type { AvalonMessageLink } from "@t3tools/contracts/avalonChat";

import { avalonNoteParts } from "./avalonChatFeed.ts";
import { placeLinks } from "./avalonMessageText.ts";

type AvalonNoticePart = {
  readonly text: string;
  readonly href: string | null;
  readonly link: AvalonMessageLink | null;
};
/**
 * A notice's line in parts, each opening a web address, what it names, or nothing. When all it names
 * is one thing, `whole` is that and the line opens it, so there is something bigger to tap.
 */
export function avalonNoticeParts(
  text: string,
  links: ReadonlyArray<AvalonMessageLink> = [],
): { readonly whole: AvalonMessageLink | null; readonly parts: ReadonlyArray<AvalonNoticePart> } {
  const parts = avalonNoteParts(text).flatMap(
    ({ text: words, href }): ReadonlyArray<AvalonNoticePart> => {
      if (href !== null) return [{ text: words, href, link: null }];
      const out: Array<AvalonNoticePart> = [];
      let from = 0;
      const plain = (to: number) => {
        if (to > from) out.push({ text: words.slice(from, to), href: null, link: null });
      };
      for (const { at, end, index } of placeLinks(words, links)) {
        plain(at);
        out.push({ text: words.slice(at, end), href: null, link: links[index]! });
        from = end;
      }
      plain(words.length);
      return out;
    },
  );
  const [first] = links;
  const same = links.every(
    ({ to }) => to._tag === "record" && first?.to._tag === "record" && to.key === first.to.key,
  );
  const whole = first !== undefined && same && parts.every((part) => part.href === null);
  return { whole: whole ? first : null, parts };
}
