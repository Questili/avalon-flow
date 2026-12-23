import type { KinMessageLink } from "@t3tools/contracts";

import { kinNoteParts } from "./kinChatFeed.ts";
import { placeLinks } from "./kinMessagePage.ts";

type KinNoticePart = {
  readonly text: string;
  readonly href: string | null;
  readonly link: KinMessageLink | null;
};
/**
 * A notice's line in parts, each opening a web address, what it names, or nothing. When all it names
 * is one thing, `whole` is that and the line opens it, so there is something bigger to tap.
 */
export function kinNoticeParts(
  text: string,
  links: ReadonlyArray<KinMessageLink> = [],
): { readonly whole: KinMessageLink | null; readonly parts: ReadonlyArray<KinNoticePart> } {
  const parts = kinNoteParts(text).flatMap(
    ({ text: words, href }): ReadonlyArray<KinNoticePart> => {
      if (href !== null) return [{ text: words, href, link: null }];
      const out: Array<KinNoticePart> = [];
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
