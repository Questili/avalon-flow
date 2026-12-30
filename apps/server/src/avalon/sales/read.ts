import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { AvalonFiles } from "../files/AvalonFiles.ts";
import { quote } from "../lead/quote.ts";
import {
  extractWebLinks,
  issuePageContinue,
  markOutside,
  rememberPages,
  resolvePageContinue,
  storedWebFileFinder,
  storedWebMemoryReader,
  webAddressForFetch,
} from "../lead/OutsideContent.ts";
import { AvalonMemoryChanges } from "../memory/MemoryChanges.ts";
import { leadTool, type Lead } from "../work/leadWork.ts";
import { PAGE_CONTINUE_UNKNOWN, PAGE_NOT_GIVEN, PAGE_QUOTE_LABEL, pageLine } from "./text.ts";
import { AvalonWebPages } from "./webPage.ts";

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
 * Reads one public page and marks the turn outside-read before returning its text. Once outside
 * text is in the turn (read by a tool or pasted in chat), only an address a person typed outside
 * quotes or a link shown verbatim goes, fetched at its recorded canonical spelling.
 */
const runWebPage = Effect.fnUntraced(function* (lead: Lead, input: typeof WebPageInput.Type) {
  const files = yield* Effect.serviceOption(AvalonFiles);
  const memoryChanges = yield* Effect.serviceOption(AvalonMemoryChanges);
  const existingFileFinder = yield* storedWebFileFinder;
  const existingMemoryReader = yield* storedWebMemoryReader;
  const decision = yield* webAddressForFetch(lead, input.url).pipe(
    Effect.provideService(
      storedWebFileFinder,
      existingFileFinder ??
        (Option.isSome(files) ? { findWebAddress: files.value.findWebAddress } : undefined),
    ),
    Effect.provideService(
      storedWebMemoryReader,
      existingMemoryReader ??
        (Option.isSome(memoryChanges) && memoryChanges.value.currentItems !== undefined
          ? { currentItems: memoryChanges.value.currentItems }
          : undefined),
    ),
  );
  if (decision._tag === "refused")
    return yield* new AvalonChatError({ reason: "not_allowed", message: PAGE_NOT_GIVEN });
  let storedContinue: string | undefined;
  if (input.continueFrom !== undefined) {
    storedContinue = yield* resolvePageContinue(lead, decision.url, input.continueFrom);
    if (storedContinue === undefined) {
      const shown = URL.canParse(decision.url)
        ? (() => {
            const parsed = new URL(decision.url);
            parsed.search = "";
            return parsed.href;
          })()
        : decision.url;
      return {
        url: shown,
        text: "",
        answer: PAGE_CONTINUE_UNKNOWN,
      };
    }
  }
  const page = yield* (yield* AvalonWebPages).read(decision.url, { continueFrom: storedContinue });
  yield* markOutside(lead, `web:${new URL(page.url).hostname.slice(0, 120)}`);
  yield* rememberPages(lead, [
    decision.url,
    page.url,
    ...page.links,
    ...(page.mediaLinks ?? []),
    ...extractWebLinks(page.text),
  ]);
  const continueToken =
    page.continueFrom === undefined
      ? undefined
      : yield* issuePageContinue(lead, [decision.url, page.url], page.continueFrom);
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

export const webPage = leadTool("AvalonSalesTools.webPage", runWebPage);
