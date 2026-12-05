import {
  KinScheduledTaskCard,
  KinWidgetId,
  kinScheduledTaskWidgetId,
  type KinOrgId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type { KinChatHub } from "../chat/KinChatHub.ts";
import type { KinChatRepository } from "../chat/KinChatRepository.ts";
import { iso } from "../dayText.ts";
import { scheduledId } from "./wait.ts";

const decodeCard = Schema.decodeUnknownOption(KinScheduledTaskCard);

export const pausedCard = (card: KinScheduledTaskCard, note?: string): KinScheduledTaskCard => ({
  ...card,
  status: "paused",
  nextRunAt: null,
  ...(note === undefined ? {} : { pauseNote: note }),
});

export const projectSchedulePause = Effect.fn("KinScheduled.projectSchedulePause")(function* (
  sql: SqlClient.SqlClient,
  orgId: KinOrgId,
  kind: "memory" | "native",
  card: KinScheduledTaskCard,
) {
  if (card.status === "deleted") return card;
  // A person's note in Scheduled is not necessarily meant for everyone reading the chat.
  const [pause] = yield* sql<{ note: string | null }>`SELECT CASE WHEN paused_by IS NULL
      THEN note ELSE NULL END AS note FROM kin_scheduled_control
    WHERE org_id = ${orgId} AND id = ${scheduledId(kind, card.itemId)}
      AND paused_at IS NOT NULL ORDER BY id`;
  return pause === undefined ? card : pausedCard(card, pause.note ?? undefined);
});

export const updateScheduleCard = Effect.fn("KinScheduled.updateScheduleCard")(function* (
  deps: {
    sql: SqlClient.SqlClient;
    repo: KinChatRepository["Service"];
    hub: Option.Option<KinChatHub["Service"]>;
  },
  orgId: KinOrgId,
  itemId: string,
  now: number,
  update: (card: KinScheduledTaskCard) => KinScheduledTaskCard | undefined,
) {
  const widgetId = KinWidgetId.make(kinScheduledTaskWidgetId(orgId, itemId));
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
