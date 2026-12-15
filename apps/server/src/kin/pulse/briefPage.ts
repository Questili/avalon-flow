import type { KinOrgId, KinWakeupId } from "@t3tools/contracts";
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

/** A page that only the house sheet styles and nothing runs in: it draws the same every day. */
export const plainBriefPage = (html: string) => !/<style|<script|\sstyle\s*=/i.test(html);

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

/** Whether a schedule woke this turn: a check-in (anyone's) or a scheduled run. */
export const scheduledWake = Effect.fn("KinBriefPage.scheduledWake")(function* (
  orgId: KinOrgId,
  wakeupId: KinWakeupId,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM kin_events WHERE org_id = ${orgId}
      AND wakeup_id = ${wakeupId}
      AND ((tag = 'pulse' AND json_extract(json, '$.checkIn') IS NOT NULL)
        OR (tag = 'deferral.due' AND json_extract(json, '$.subject.type') = 'scheduled_task'))
    LIMIT 1`;
  return rows.length > 0;
});
