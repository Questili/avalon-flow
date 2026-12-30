import type { AvalonOrgId, AvalonWakeupId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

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
 * is judged on posting one: a schedule woke it, nobody spoke in it, and only avalon_send reaches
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
export const scheduledWake = Effect.fn("AvalonBriefPage.scheduledWake")(function* (
  orgId: AvalonOrgId,
  wakeupId: AvalonWakeupId,
  lane: Parameters<typeof toldToPostPage>[0],
) {
  const sql = yield* SqlClient.SqlClient;
  const events = yield* sql<{
    _tag: string;
    checkIn: string | null;
    subjectType: string | null;
  }>`SELECT tag AS "_tag", json_extract(json, '$.checkIn') AS "checkIn",
      json_extract(json, '$.subject.type') AS "subjectType"
    FROM avalon_events WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId} ORDER BY event_id`;
  return toldToPostPage(
    lane,
    events.map((event) => ({
      _tag: event._tag,
      checkIn: event.checkIn,
      ...(event.subjectType === null ? {} : { subject: { type: event.subjectType } }),
    })),
  );
});
