import { KinChatError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { quote } from "../lead/quote.ts";
import {
  extractWebLinks,
  markOutside,
  rememberPages,
  webAddressForFetch,
} from "../lead/OutsideContent.ts";
import { leadTool, type Lead } from "../work/leadWork.ts";
import { PAGE_NOT_GIVEN, PAGE_QUOTE_LABEL, pageLine } from "./text.ts";
import { KinWebPages } from "./webPage.ts";

export const WebPageInput = Schema.Struct({
  url: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2_000)),
});
export const WebPageResult = Schema.Struct({
  /** Where the page ended up, after any redirect, without its query. */
  url: Schema.String,
  /** The page's title and readable text, quoted as outside text. */
  text: Schema.String,
  cut: Schema.optional(Schema.Literal(true)),
  answer: Schema.String,
});

/**
 * Reads one public page and marks the turn outside-read before returning its text. Once outside
 * text is in the turn (read by a tool or pasted in chat), only an address a person typed outside
 * quotes or a link shown verbatim goes, fetched at its recorded canonical spelling.
 */
const runWebPage = Effect.fnUntraced(function* (lead: Lead, input: typeof WebPageInput.Type) {
  const decision = yield* webAddressForFetch(lead, input.url);
  if (decision._tag === "refused")
    return yield* new KinChatError({ reason: "not_allowed", message: PAGE_NOT_GIVEN });
  const page = yield* (yield* KinWebPages).read(decision.url);
  yield* markOutside(lead, `web:${new URL(page.url).hostname.slice(0, 120)}`);
  yield* rememberPages(lead, [
    decision.url,
    page.url,
    ...page.links,
    ...extractWebLinks(page.text),
  ]);
  const moreLinks = page.links.filter((link) => !page.text.includes(`(${link})`));
  const shown = new URL(page.url);
  shown.search = "";
  return {
    url: shown.href,
    text: quote(PAGE_QUOTE_LABEL, {
      url: shown.href,
      title: page.title,
      text: page.text,
      // A link past the cut is one the text above no longer shows.
      ...(moreLinks.length > 0 ? { more_links: moreLinks } : {}),
    }),
    ...(page.cut ? { cut: true as const } : {}),
    answer: pageLine(page.text.length, page.cut),
  };
});

export const webPage = leadTool("KinSalesTools.webPage", runWebPage);
