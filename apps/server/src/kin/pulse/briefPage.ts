import { KIN_MONEY_SECTION, type KinOrgId, type KinWakeupId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * The house look of a page a scheduled turn posts: the agent writes plain sections and this sheet,
 * over the page's theme (`t3-theme`: the app's fonts and colours, light and dark), draws them the
 * same way every day. Nothing moves and nothing loads.
 */
const BRIEF_PAGE_STYLE =
  '<style id="kin-brief">' +
  "body{font-size:15px;line-height:1.5}" +
  "section{padding:12px 0;border-top:1px solid var(--border)}" +
  "section:first-of-type{border-top:0;padding-top:0}" +
  "h1{font-size:19px;line-height:1.3;margin:0 0 8px}" +
  "h2{font-size:12px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--muted-foreground);margin:0 0 6px}" +
  "h3{font-size:15px;margin:8px 0 2px}" +
  "p{margin:0 0 6px}p:last-child{margin-bottom:0}" +
  "ul,ol{margin:0;padding-left:20px}li{margin:3px 0}" +
  "strong{font-weight:600}small{color:var(--muted-foreground)}" +
  "table{display:block;overflow-x:auto;border-collapse:collapse;font-variant-numeric:tabular-nums;max-width:100%}" +
  "th,td{text-align:left;padding:4px 10px 4px 0;border-bottom:1px solid var(--border);vertical-align:top}" +
  "th{font-weight:500;color:var(--muted-foreground)}" +
  "*{animation:none!important;transition:none!important}" +
  "</style>";

const LEADING_DOCTYPE = /^\uFEFF?\s*<!doctype[^>]*>/i;

/**
 * The page with the house sheet ahead of the agent's own markup, once, behind a doctype: a sheet
 * ahead of the doctype would leave the served page in quirks mode (`kinVisualPageDocument` keeps
 * only a leading one). The parser puts a sheet before `<html>` or `<head>` in the head.
 */
export const withBriefStyle = (html: string) => {
  if (html.includes('<style id="kin-brief">')) return html;
  const doctype = LEADING_DOCTYPE.exec(html)?.[0];
  return `${doctype ?? "<!doctype html>"}${BRIEF_PAGE_STYLE}${html.slice(doctype?.length ?? 0)}`;
};

const PLAIN_TAGS = new Set([
  "html",
  "head",
  "body",
  "main",
  "section",
  "header",
  "footer",
  "h1",
  "h2",
  "h3",
  "p",
  "ul",
  "ol",
  "li",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "th",
  "td",
  "strong",
  "b",
  "em",
  "i",
  "small",
  "code",
  "br",
  "hr",
  "span",
  "div",
  "a",
]);
const PLAIN_LINK = /^(?:https?:|mailto:)/i;
const TAG_NAME = /[a-zA-Z][a-zA-Z0-9]*/y;
const ATTRIBUTE = /[^\s"'>/=]+/y;
const UNQUOTED = /[^\s>]*/y;
const DOCTYPE = /!doctype\s+html\s*>/iy;
const SPACE = /[\s/]*/y;

const sticky = (pattern: RegExp, html: string, at: number) => {
  pattern.lastIndex = at;
  const match = pattern.exec(html);
  return match === null ? undefined : { text: match[0], end: pattern.lastIndex };
};

/**
 * A page only the house sheet draws, the shape `SCHEDULED_PAGE_RULE` asks for: the tags above with
 * no attribute but a link's http, https or mailto `href`. Read in one pass; anything else (a
 * handler, a load, a style, a comment, any other tag) goes through the preview.
 */
export const plainBriefPage = (html: string) => {
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf("<", at);
    if (open === -1) return true;
    const next = html[open + 1] ?? "";
    if (next === "!") {
      const doctype = sticky(DOCTYPE, html, open + 1);
      if (doctype === undefined) return false;
      at = doctype.end;
      continue;
    }
    const closing = next === "/";
    const name = sticky(TAG_NAME, html, open + (closing ? 2 : 1));
    if (name === undefined) {
      if (closing) return false;
      at = open + 1; // A `<` that opens no tag is text.
      continue;
    }
    const tag = name.text.toLowerCase();
    if (!PLAIN_TAGS.has(tag)) return false;
    let i = name.end;
    while (i < html.length) {
      i = sticky(SPACE, html, i)?.end ?? i;
      if (html[i] === ">") break;
      const attribute = closing ? undefined : sticky(ATTRIBUTE, html, i);
      if (attribute === undefined) return false;
      i = sticky(SPACE, html, attribute.end)?.end ?? attribute.end;
      let value: string | undefined;
      if (html[i] === "=") {
        i = sticky(SPACE, html, i + 1)?.end ?? i + 1;
        const quote = html[i];
        if (quote === '"' || quote === "'") {
          const end = html.indexOf(quote, i + 1);
          if (end === -1) return false;
          value = html.slice(i + 1, end);
          i = end + 1;
        } else {
          const bare = sticky(UNQUOTED, html, i) ?? { text: "", end: i };
          value = bare.text;
          i = bare.end;
        }
      }
      if (
        tag !== "a" ||
        attribute.text.toLowerCase() !== "href" ||
        value === undefined ||
        !PLAIN_LINK.test(value.trim())
      )
        return false;
    }
    if (html[i] !== ">") return false;
    at = i + 1;
  }
  return true;
};

const tagAt = (html: string, at: number, name: string) =>
  html.slice(at, at + name.length).toLowerCase() === name &&
  !/[\w-]/.test(html[at + name.length] ?? "");

/**
 * A page's words: tags, and script and style bodies, left out in one pass over a page of up to
 * `KIN_VISUAL_MAX_BYTES`. Each search starts where the last ended; an unclosed tag ends the text.
 */
export const pageText = (html: string) => {
  let out = "";
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf("<", at);
    if (open === -1) return out + html.slice(at);
    out += `${html.slice(at, open)} `;
    const close = html.indexOf(">", open);
    if (close === -1) return out;
    at = close + 1;
    const body = tagAt(html, open + 1, "script")
      ? "script"
      : tagAt(html, open + 1, "style")
        ? "style"
        : null;
    if (body === null) continue;
    let end = html.indexOf("</", at);
    while (end !== -1 && !tagAt(html, end + 2, body)) end = html.indexOf("</", end + 2);
    if (end === -1) return out;
    const shut = html.indexOf(">", end);
    if (shut === -1) return out;
    at = shut + 1;
  }
  return out;
};

/** A section's title and words, for each `<section>` of a page, in one pass. */
export const pageSections = (html: string) =>
  html.split(/<section\b/i).map((part) => {
    const head = part.search(/<h[1-3]\b/i);
    const start = head === -1 ? -1 : part.indexOf(">", head);
    const rest = start === -1 ? "" : part.slice(start + 1);
    const end = rest.search(/<\/h[1-3]\b/i);
    return {
      title: start === -1 || end === -1 ? null : pageText(rest.slice(0, end)).trim(),
      text: pageText(part),
    };
  });

type Section = { readonly title: string | null; readonly text: string };

/**
 * What Kin's Money lines check against (`morningMoneyLines`): `said`, the Money sections of the
 * reply and the page, may name a client or an invoice; `numbers`, the whole page, only an
 * invoice's number. A client named under Work never drops their overdue invoice.
 */
export const pageMoneyWords = (reply: ReadonlyArray<Section>, page: ReadonlyArray<Section>) => {
  const money = ({ title }: Section) =>
    title !== null && KIN_MONEY_SECTION.match.test(title.trim());
  return {
    said: [...reply, ...page]
      .filter(money)
      .map(({ text }) => text)
      .join("\n"),
    numbers: page.map(({ text }) => text).join("\n"),
  };
};

/** An event a schedule raised: a check-in (anyone's) or a scheduled run. */
export const scheduledEvent = (event: {
  readonly _tag: string;
  readonly checkIn?: unknown;
  readonly subject?: { readonly type: string };
}) =>
  (event._tag === "pulse" && event.checkIn != null) ||
  (event._tag === "deferral.due" && event.subject?.type === "scheduled_task");

/**
 * Whether a turn is told to post its result as a page (`SCHEDULED_PAGE_RULE` in its header) and so
 * is judged on posting one: a schedule woke it, nobody spoke in it, and only kin_send reaches
 * anyone. The header and the server's checks both ask this, so the two can't differ.
 */
export const toldToPostPage = (
  lane:
    | {
        readonly mode: "reply" | "notice";
        readonly voice?: "text" | "send";
        readonly team?: true;
        readonly quiet?: true;
      }
    | undefined,
  events: ReadonlyArray<Parameters<typeof scheduledEvent>[0]>,
) =>
  lane !== undefined &&
  lane.mode !== "reply" &&
  lane.team !== true &&
  lane.voice === "send" &&
  lane.quiet !== true &&
  events.some(scheduledEvent);

/** `toldToPostPage` for a running wake-up, from its stored events. */
export const scheduledWake = Effect.fn("KinBriefPage.scheduledWake")(function* (
  orgId: KinOrgId,
  wakeupId: KinWakeupId,
  lane: Parameters<typeof toldToPostPage>[0],
) {
  const sql = yield* SqlClient.SqlClient;
  const events = yield* sql<{
    _tag: string;
    checkIn: string | null;
    subjectType: string | null;
  }>`SELECT tag AS "_tag", json_extract(json, '$.checkIn') AS "checkIn",
      json_extract(json, '$.subject.type') AS "subjectType"
    FROM kin_events WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId} ORDER BY event_id`;
  return toldToPostPage(
    lane,
    events.map((event) => ({
      _tag: event._tag,
      checkIn: event.checkIn,
      ...(event.subjectType === null ? {} : { subject: { type: event.subjectType } }),
    })),
  );
});
