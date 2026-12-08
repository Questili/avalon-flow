import { KinChatError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { quote } from "../lead/quote.ts";
import {
  extractWebLinks,
  issuePageContinue,
  markOutside,
  outsideRead,
  rememberPages,
  resolvePageContinue,
  stripWebFragment,
  webAddressAllowed,
} from "../lead/OutsideContent.ts";
import { leadTool, type Lead } from "../work/leadWork.ts";
import { PAGE_CONTINUE_UNKNOWN, PAGE_NOT_GIVEN, PAGE_QUOTE_LABEL, pageLine } from "./text.ts";
import { KinWebPages } from "./webPage.ts";

export const WebPageInput = Schema.Struct({
  url: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2_000)),
  continueFrom: Schema.optional(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(40))),
});
export const WebPageResult = Schema.Struct({
  /** Where the page ended up, after any redirect, without its query. */
  url: Schema.String,
  /** The page's title and readable text, quoted as outside text. */
  text: Schema.String,
  cut: Schema.optional(Schema.Literal(true)),
  /** Token to pass as `continueFrom` on the next `web_page` call when more content follows. */
  continueFrom: Schema.optional(Schema.String),
  answer: Schema.String,
});

/**
 * One public page, read through the guard; the turn is marked outside-read before its text
 * returns. After outside text, an address could carry what the turn knows to whoever owns the
 * site, so only one a person typed this turn or a link something this turn read gave, goes.
 */
const runWebPage = Effect.fnUntraced(function* (lead: Lead, input: typeof WebPageInput.Type) {
  const address = stripWebFragment(input.url.trim());
  if ((yield* outsideRead(lead)) && !(yield* webAddressAllowed(lead, address)))
    return yield* new KinChatError({ reason: "not_allowed", message: PAGE_NOT_GIVEN });
  let storedContinue: string | undefined;
  if (input.continueFrom !== undefined) {
    storedContinue = yield* resolvePageContinue(lead, address, input.continueFrom);
    if (storedContinue === undefined) {
      const shown = URL.canParse(address)
        ? (() => {
            const parsed = new URL(address);
            parsed.search = "";
            return parsed.href;
          })()
        : address;
      return {
        url: shown,
        text: "",
        answer: PAGE_CONTINUE_UNKNOWN,
      };
    }
  }
  const page = yield* (yield* KinWebPages).read(address, { continueFrom: storedContinue });
  yield* markOutside(lead, `web:${new URL(page.url).hostname.slice(0, 120)}`);
  yield* rememberPages(lead, [address, page.url, ...page.links, ...extractWebLinks(page.text)]);
  const continueToken =
    page.continueFrom === undefined
      ? undefined
      : yield* issuePageContinue(lead, [address, page.url], page.continueFrom);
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
    ...(continueToken !== undefined ? { continueFrom: continueToken } : {}),
    answer: pageLine(page.text.length, page.cut, continueToken),
  };
});

export const webPage = leadTool("KinSalesTools.webPage", runWebPage);
