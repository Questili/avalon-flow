import type { KinOrgId, KinWakeupId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * The house look of a page a scheduled turn posts: the agent writes plain sections and this sheet,
 * over the page's theme (`t3-theme`: the app's fonts and colours, light and dark), draws them the
 * same way every day. Nothing moves and nothing loads.
 */
export const BRIEF_PAGE_STYLE =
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

/** The page with the house sheet ahead of the agent's own markup, once. */
export const withBriefStyle = (html: string) =>
  html.includes('<style id="kin-brief">') ? html : `${BRIEF_PAGE_STYLE}${html}`;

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
