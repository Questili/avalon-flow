import { kinBodyMarkdown } from "@t3tools/client-runtime/kin/kinChatFeed";
import {
  kinDrawnWords,
  kinLinkedMarkdown,
  kinLinkOf,
} from "@t3tools/client-runtime/kin/kinMessagePage";
import type { KinLinkedInWords } from "@t3tools/client-runtime/kin/kinReplyButtons";
import type { KinMessageLink } from "@t3tools/contracts";
import type { ElementContent, Root } from "hast";

import { wordsHast } from "../markdown/wordsHast";

// As ChatMarkdown draws a Kin message: line breaks on, raw HTML parsed. Math on, since a reader
// may turn it on and `$…$` then swallows a link; a link only one setting draws doesn't count.
const DRAWN = {
  math: true,
  breaks: true,
  escapeHtml: false,
  insights: false,
  extensions: {},
} as const;

const CACHE_MAX = 400;
const drawnHrefs = new Map<string, ReadonlyArray<string>>();

/** The hrefs of the links ChatMarkdown's own parser makes of `markdown`. */
function hrefsOf(markdown: string): ReadonlyArray<string> {
  const known = drawnHrefs.get(markdown);
  if (known !== undefined) return known;
  const hrefs: string[] = [];
  const visit = (nodes: ReadonlyArray<ElementContent | Root["children"][number]>) => {
    for (const node of nodes) {
      if (node.type !== "element") continue;
      const href = node.properties.href;
      if (node.tagName === "a" && typeof href === "string") hrefs.push(href);
      else visit(node.children);
    }
  };
  visit(wordsHast(markdown, DRAWN).children);
  if (drawnHrefs.size >= CACHE_MAX) drawnHrefs.clear();
  drawnHrefs.set(markdown, hrefs);
  return hrefs;
}

/**
 * The links a message's words open on this screen: each stretch it draws, linked and normalized
 * as `KinLinkedMarkdown` does, then parsed by the renderer. Code, indented code, raw HTML and
 * anything else that doesn't come out as a link leaves its target's button in place.
 */
export const kinLinkedInWords: KinLinkedInWords = (message) => {
  const links = message.links;
  const drawn = new Set<KinMessageLink>();
  if (links === undefined || links.length === 0) return drawn;
  for (const words of kinDrawnWords(message))
    for (const href of hrefsOf(kinLinkedMarkdown(kinBodyMarkdown(words), links))) {
      const link = kinLinkOf(href, links);
      if (link !== null) drawn.add(link);
    }
  return drawn;
};
