import { KinChatError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { quote } from "../lead/quote.ts";
import {
  extractWebLinks,
  markOutside,
  normalizeWebAddress,
  outsideRead,
  rememberPages,
  rememberTextLinks,
  seenPage,
} from "../lead/OutsideContent.ts";
import { leadTool, type Lead } from "../work/leadWork.ts";
import { PAGE_NOT_GIVEN, PAGE_QUOTE_LABEL, pageLine } from "./text.ts";
import { KinWebPages } from "./webPage.ts";
import { typedBy } from "../chat/keySent.ts";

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

const QUOTE_LINE = /^[ \t]*>/;
// CommonMark: a backtick fence's info string cannot contain a backtick.
const FENCE_LINE = /^[ \t]*(`{3,}(?![^`]*`)|~{3,})/;
const FORWARDED_DIVIDER =
  /^[ \t]*-{2,}[ \t]*(?:original message|forwarded message|begin forwarded message)[ \t]*-*[ \t]*$/i;
const FORWARDED_INTRO = /^[ \t]*(?:begin[ \t]+)?forwarded message:[ \t]*$/i;
const FROM_HEADER = /^[ \t]*from:(?:[ \t]|$)/i;
const MAIL_HEADER_STRONG = /^[ \t]*(?:sent|date|reply-to):(?:[ \t]|$)/i;
const MAIL_HEADER_ANY = /^[ \t]*(?:from|sent|date|to|cc|subject|reply-to):(?:[ \t]|$)/i;
const ON_WROTE_LINE = /^[ \t]*on\b.+\bwrote:[ \t]*$/i;
const ON_START = /^[ \t]*on\b/i;
const WROTE_END = /\bwrote:[ \t]*$/i;

const stripFragment = (address: string) => {
  const hash = address.indexOf("#");
  return hash < 0 ? address : address.slice(0, hash);
};

const unquote = (line: string) => line.replace(/^[ \t]*(?:>[ \t]*)+/, "");

// Pasted emails land in `kin_messages.body` as plain text, so separate `>` quotes, fenced blocks,
// and forwarded/reply blocks (anything below has no reliable end delimiter) from the person's own
// typed lines. Links in the quoted part are recorded as shown (exact match only).
const splitTypedText = (body: string) => {
  const lines = body.split(/\r?\n/);
  const typed: Array<string> = [];
  const quoted: Array<string> = [];
  let fence: { readonly char: string; readonly length: number } | undefined;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (fence !== undefined) {
      quoted.push(line);
      const close = FENCE_LINE.exec(line)?.[1];
      if (
        close !== undefined &&
        close[0] === fence.char &&
        close.length >= fence.length &&
        line.trim() === close
      )
        fence = undefined;
      continue;
    }
    if (QUOTE_LINE.test(line)) {
      quoted.push(unquote(line));
      continue;
    }
    const open = FENCE_LINE.exec(line)?.[1];
    if (open !== undefined) {
      quoted.push(line);
      fence = { char: open[0]!, length: open.length };
      continue;
    }
    if (
      FORWARDED_DIVIDER.test(line) ||
      FORWARDED_INTRO.test(line) ||
      FROM_HEADER.test(line) ||
      ON_WROTE_LINE.test(line)
    ) {
      quoted.push(...lines.slice(i).map(unquote));
      break;
    }
    const next = lines[i + 1];
    if (
      next !== undefined &&
      ((ON_START.test(line) &&
        next.trim() !== "" &&
        !QUOTE_LINE.test(next) &&
        WROTE_END.test(next)) ||
        (MAIL_HEADER_ANY.test(line) &&
          MAIL_HEADER_ANY.test(next) &&
          (MAIL_HEADER_STRONG.test(line) || MAIL_HEADER_STRONG.test(next))))
    ) {
      quoted.push(...lines.slice(i).map(unquote));
      break;
    }
    typed.push(line);
  }
  return {
    typedText: typed.join("\n"),
    quotedText: quoted.join("\n"),
    hasQuoted: quoted.length > 0,
  };
};

/** Chat messages that woke this turn, split into the person's own text and any pasted/quoted part. */
const wakingMessages = Effect.fnUntraced(function* (lead: Lead) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ body: string; typed: number }>`SELECT m.body,
      CASE WHEN ${typedBy(sql, "m", sql.literal("json_extract(e.json, '$.provenance.personId')"), sql.literal("json_extract(e.json, '$.chatId')"))}
        THEN 1 ELSE 0 END AS typed
    FROM kin_events e
    JOIN kin_messages m ON m.org_id = e.org_id AND m.message_id = json_extract(e.json, '$.messageId')
      AND m.chat_id = json_extract(e.json, '$.chatId')
    WHERE e.org_id = ${lead.orgId} AND e.agent_id = ${lead.agentId}
      AND e.wakeup_id = ${lead.wakeupId} AND e.tag = 'chat.message'`;
  return rows.map((row) => ({ ...splitTypedText(row.body), typed: row.typed === 1 }));
});

const typedMatch = (
  messages: ReadonlyArray<{ readonly typed: boolean; readonly typedText: string }>,
  address: string,
): string | undefined => {
  const wanted = normalizeWebAddress(address);
  if (wanted === undefined) return undefined;
  for (const message of messages) {
    if (!message.typed) continue;
    for (const link of extractWebLinks(message.typedText)) {
      if (normalizeWebAddress(link) === wanted) return link;
    }
  }
  return undefined;
};

/**
 * Reads one public page and marks the turn outside-read before returning its text. Once outside
 * text is in the turn (read by a tool or pasted in chat), only an address a person typed outside
 * quotes or a link shown verbatim goes, fetched at its recorded canonical spelling.
 */
const runWebPage = Effect.fnUntraced(function* (lead: Lead, input: typeof WebPageInput.Type) {
  const address = stripFragment(input.url.trim());
  let target = seenPage(lead, address);
  if (target === undefined) {
    const outside = yield* outsideRead(lead);
    const messages = yield* wakingMessages(lead);
    const hasQuoted = messages.some((message) => message.hasQuoted);
    const quotedTexts = messages
      .filter((message) => message.typed && message.hasQuoted)
      .map((message) => message.quotedText);
    if (quotedTexts.length > 0) yield* rememberTextLinks(lead, quotedTexts);
    if (outside || hasQuoted) {
      target = typedMatch(messages, address) ?? seenPage(lead, address);
      if (target === undefined)
        return yield* new KinChatError({ reason: "not_allowed", message: PAGE_NOT_GIVEN });
    } else {
      target = address;
    }
  }
  const page = yield* (yield* KinWebPages).read(target);
  yield* markOutside(lead, `web:${new URL(page.url).hostname.slice(0, 120)}`);
  yield* rememberPages(lead, [target, page.url, ...page.links, ...extractWebLinks(page.text)]);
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
