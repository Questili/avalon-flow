import {
  AvalonWidgetId,
  type AvalonOrgId,
  type AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import {
  type AvalonDeferralCard,
  AvalonScheduledTaskCard,
  avalonScheduledTaskWidgetId,
} from "@t3tools/contracts/avalonLead";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type { AvalonChatHub } from "../chat/AvalonChatHub.ts";
import type { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import { iso } from "../dayText.ts";
import { scheduledId } from "./wait.ts";

const decodeCard = Schema.decodeUnknownOption(AvalonScheduledTaskCard);

export const pausedCard = (
  card: AvalonScheduledTaskCard,
  note?: string,
): AvalonScheduledTaskCard => ({
  ...card,
  status: "paused",
  nextRunAt: null,
  ...(note === undefined ? {} : { pauseNote: note }),
});

export const projectSchedulePause = Effect.fn("AvalonScheduled.projectSchedulePause")(function* (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  kind: "memory" | "native",
  card: AvalonScheduledTaskCard,
) {
  if (card.status === "deleted") return card;
  // A person's note in Scheduled is not necessarily meant for everyone reading the chat.
  const [pause] = yield* sql<{ note: string | null }>`SELECT CASE WHEN paused_by IS NULL
      THEN note ELSE NULL END AS note FROM avalon_scheduled_control
    WHERE org_id = ${orgId} AND id = ${scheduledId(kind, card.itemId)}
      AND paused_at IS NOT NULL ORDER BY id`;
  return pause === undefined ? card : pausedCard(card, pause.note ?? undefined);
});

/**
 * A one-off's card with whether Scheduled holds it now. The pauser's note stays in Scheduled: it is
 * not necessarily meant for everyone reading the chat.
 */
export const projectOncePause = Effect.fn("AvalonScheduled.projectOncePause")(function* (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  { paused: _paused, ...card }: AvalonDeferralCard,
) {
  if (card.phase !== undefined) return card;
  const [pause] = yield* sql<{ personId: AvalonPersonId | null; name: string | null }>`SELECT
      p.person_id AS "personId", p.display_name AS name
    FROM avalon_scheduled_control x
    LEFT JOIN avalon_people p ON p.org_id = x.org_id AND p.person_id = x.paused_by
    WHERE x.org_id = ${orgId} AND x.id = ${scheduledId("once", card.itemId)}
      AND x.paused_at IS NOT NULL ORDER BY x.id`;
  if (pause === undefined) return card;
  const { personId, name } = pause;
  return {
    ...card,
    paused: { by: personId === null || name === null ? null : { personId, name } },
  };
});

export const updateScheduleCard = Effect.fn("AvalonScheduled.updateScheduleCard")(function* (
  deps: {
    sql: SqlClient.SqlClient;
    repo: AvalonChatRepository["Service"];
    hub: Option.Option<AvalonChatHub["Service"]>;
  },
  orgId: AvalonOrgId,
  itemId: string,
  now: number,
  update: (card: AvalonScheduledTaskCard) => AvalonScheduledTaskCard | undefined,
) {
  const widgetId = AvalonWidgetId.make(avalonScheduledTaskWidgetId(orgId, itemId));
  const widget = yield* deps.repo.getWidget({ orgId, widgetId });
  if (
    Option.isNone(widget) ||
    widget.value.closedAt !== null ||
    widget.value.type !== "scheduled_task"
  )
    return;
  const card = Option.getOrUndefined(decodeCard(widget.value.state));
  if (card === undefined || card.status === "deleted") return;
  const state = update(card);
  if (state === undefined) return;
  const changed = yield* deps.repo.updateWidget({
    ...widget.value,
    audience: "chat",
    state,
    expectedRevision: widget.value.revision,
    updatedAt: iso(now),
  });
  if (Option.isSome(deps.hub))
    yield* deps.sql.afterCommit(
      deps.hub.value.publish({ type: "widget.updated", orgId, widget: changed }),
    );
});
