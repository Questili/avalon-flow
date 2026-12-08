import { KinChatError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { quote } from "../lead/quote.ts";
import { markOutside, outsideRead, pageSeen, rememberPages } from "../lead/OutsideContent.ts";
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
const ON_WROTE_LINE = /^[ \t]*on\b.+\bwrote:[ \t]*$/i;
const ON_START = /^[ \t]*on\b/i;
const WROTE_END = /\bwrote:[ \t]*$/i;

const URL_TOKEN = /(?:^|[\s([<"'`“‘«*_~])(https?:\/\/[^\s<>'"`“”‘’»]+)/gi;
const TRAILING_PUNCT = /[.,;:!?'"`”’»>*]+$/;
const CLOSERS = [
  [")", "("],
  ["]", "["],
  ["}", "{"],
] as const;

const countChar = (text: string, char: string) => {
  let count = 0;
  for (let i = 0; i < text.length; i += 1) if (text[i] === char) count += 1;
  return count;
};

const normalizeAddress = (raw: string): string | undefined => {
  if (!URL.canParse(raw)) return undefined;
  const url = new URL(raw);
  url.hash = "";
  if (url.pathname.length > 1 && url.pathname.endsWith("/"))
    url.pathname = url.pathname.slice(0, -1);
  return url.href;
};

const stripTrailing = (raw: string) => {
  let value = raw;
  for (let step = 0; step < raw.length; step += 1) {
    const trimmed = value.replace(TRAILING_PUNCT, "");
    if (trimmed !== value) {
      value = trimmed;
      continue;
    }
    let changed = false;
    for (const [close, open] of CLOSERS) {
      if (value.endsWith(close) && countChar(value, close) > countChar(value, open)) {
        value = value.slice(0, -1);
        changed = true;
        break;
      }
    }
    if (!changed) return value;
  }
  return value;
};

// Pasted emails land in `kin_messages.body` as plain text, so skip `>` quotes and fenced blocks
// and stop at forwarded/reply markers (anything below has no reliable end delimiter).
const ownTypedText = (body: string) => {
  const lines = body.split(/\r?\n/);
  const kept: Array<string> = [];
  let fence: { readonly char: string; readonly length: number } | undefined;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (fence !== undefined) {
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
    if (QUOTE_LINE.test(line)) continue;
    const open = FENCE_LINE.exec(line)?.[1];
    if (open !== undefined) {
      fence = { char: open[0]!, length: open.length };
      continue;
    }
    if (
      FORWARDED_DIVIDER.test(line) ||
      FORWARDED_INTRO.test(line) ||
      FROM_HEADER.test(line) ||
      ON_WROTE_LINE.test(line)
    )
      break;
    const next = lines[i + 1];
    if (
      ON_START.test(line) &&
      next !== undefined &&
      next.trim() !== "" &&
      !QUOTE_LINE.test(next) &&
      WROTE_END.test(next)
    )
      break;
    kept.push(line);
  }
  return kept.join("\n");
};

const typedAddresses = (body: string): ReadonlySet<string> => {
  const found = new Set<string>();
  const text = ownTypedText(body);
  for (const match of text.matchAll(URL_TOKEN)) {
    const normalized = normalizeAddress(stripTrailing(match[1]!));
    if (normalized !== undefined) found.add(normalized);
  }
  return found;
};

/** Whether a person's own unquoted message that woke this turn carries the address as a token. */
const personGave = Effect.fnUntraced(function* (lead: Lead, address: string) {
  const wanted = normalizeAddress(address);
  if (wanted === undefined) return false;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ body: string }>`SELECT m.body FROM kin_events e
    JOIN kin_messages m ON m.org_id = e.org_id AND m.message_id = json_extract(e.json, '$.messageId')
      AND m.chat_id = json_extract(e.json, '$.chatId')
    WHERE e.org_id = ${lead.orgId} AND e.agent_id = ${lead.agentId}
      AND e.wakeup_id = ${lead.wakeupId} AND e.tag = 'chat.message'
      AND ${typedBy(sql, "m", sql.literal("json_extract(e.json, '$.provenance.personId')"), sql.literal("json_extract(e.json, '$.chatId')"))}`;
  return rows.some((row) => typedAddresses(row.body).has(wanted));
});

/**
 * One public page, read through the guard; the turn is marked outside-read before its text
 * returns. After outside text, an address could carry what the turn knows to whoever owns the
 * site, so only one a person typed this turn or a link something this turn read gave, goes.
 */
const runWebPage = Effect.fnUntraced(function* (lead: Lead, input: typeof WebPageInput.Type) {
  const address = input.url.trim();
  if ((yield* outsideRead(lead)) && !pageSeen(lead, address) && !(yield* personGave(lead, address)))
    return yield* new KinChatError({ reason: "not_allowed", message: PAGE_NOT_GIVEN });
  const page = yield* (yield* KinWebPages).read(address);
  yield* markOutside(lead, `web:${new URL(page.url).hostname.slice(0, 120)}`);
  yield* rememberPages(lead, [address, page.url, ...page.links]);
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
