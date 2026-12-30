import {
  AvalonChatError,
  AvalonChatId,
  AvalonMessageId,
  AvalonPersonId,
  AvalonWidgetId,
  type AvalonOrgId,
  type AvalonWakeupId,
} from "@t3tools/contracts/avalonChat";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { iso } from "../dayText.ts";
import { AvalonChatHub } from "./AvalonChatHub.ts";
import { AvalonChatRepository, type WriteAudience } from "./AvalonChatRepository.ts";

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });

/** The person who owns an agent: whom its cards for the owner alone wait on. */
export const ownerOf = Effect.fn("AvalonOwnerCards.ownerOf")(function* (
  orgId: AvalonOrgId,
  agentId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{
    personId: string;
  }>`SELECT owner_person_id AS "personId" FROM avalon_agents
    WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
  if (row === undefined) return yield* invalid("No owner found.");
  return AvalonPersonId.make(row.personId);
});

/**
 * Posts a card of Avalon's own, for the owner alone, waiting on them; the same id twice is one card.
 * With `to`, it waits on that person instead, in a chat only they read (`chat` when not the owner).
 */
export const postCard = Effect.fn("AvalonOwnerCards.postCard")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly chatId: string;
  readonly agentId: string;
  readonly widgetId: string;
  readonly type: string;
  readonly text: string;
  readonly state: unknown;
  readonly needsAnswer?: false;
  readonly to?: AvalonPersonId;
  /** The turn the card answers, so its push follows that turn's rules (an answer to an ask rings). */
  readonly sourceWakeupId?: AvalonWakeupId;
}) {
  const repo = yield* AvalonChatRepository;
  const hub = yield* AvalonChatHub;
  const sql = yield* SqlClient.SqlClient;
  const widgetId = AvalonWidgetId.make(input.widgetId);
  if (Option.isSome(yield* repo.getWidget({ orgId: input.orgId, widgetId }))) return widgetId;
  const owner = yield* ownerOf(input.orgId, input.agentId);
  const to = input.to ?? owner;
  const awaiting = input.needsAnswer === false ? [] : [to];
  const audience: WriteAudience = to === owner ? "owner" : "chat";
  const at = iso(yield* Clock.currentTimeMillis);
  const chatId = AvalonChatId.make(input.chatId);
  const message = yield* repo.insertMessage({
    orgId: input.orgId,
    chatId,
    audience,
    messageId: AvalonMessageId.make(input.widgetId),
    author: { _tag: "system" },
    kind: "system",
    body: input.text,
    intent: null,
    mentions: [],
    replyTo: null,
    widgetId: null,
    floorRunId: null,
    status: "posted",
    sentBy: null,
    clientMessageId: null,
    createdAt: at,
    editedAt: null,
    ...(input.sourceWakeupId === undefined ? {} : { sourceWakeupId: input.sourceWakeupId }),
  });
  const widget = {
    orgId: input.orgId,
    chatId,
    messageId: message.messageId,
    widgetId,
    widgetClass: "native" as const,
    type: input.type,
    state: input.state,
    source: null,
    feed: null,
    awaiting,
    pinnedAt: null,
    closedAt: null,
    updatedAt: at,
  };
  yield* repo.insertWidget({ ...widget, audience });
  yield* sql.afterCommit(
    hub.publish({ type: "message.posted", orgId: input.orgId, message: { ...message, widgetId } }),
  );
  yield* sql.afterCommit(
    hub.publish({ type: "widget.updated", orgId: input.orgId, widget: { ...widget, revision: 1 } }),
  );
  return widgetId;
});

/**
 * Replaces a card's state, closing it when the owner has nothing more to do on it; reopened, it
 * waits on `awaiting` again when given.
 */
export const updateCard = Effect.fn("AvalonOwnerCards.updateCard")(function* (
  orgId: AvalonOrgId,
  widgetId: string,
  state: unknown,
  closed: boolean,
  awaiting?: ReadonlyArray<AvalonPersonId>,
  audience: WriteAudience = "owner",
) {
  const repo = yield* AvalonChatRepository;
  const hub = yield* AvalonChatHub;
  const sql = yield* SqlClient.SqlClient;
  const found = yield* repo.getWidget({ orgId, widgetId: AvalonWidgetId.make(widgetId) });
  if (Option.isNone(found)) return;
  const at = iso(yield* Clock.currentTimeMillis);
  const owner = found.value.awaiting.length > 0 ? found.value.awaiting : (awaiting ?? []);
  const widget = yield* repo.updateWidget({
    ...found.value,
    audience,
    state,
    awaiting: closed ? [] : owner,
    expectedRevision: found.value.revision,
    closedAt: closed ? at : null,
    updatedAt: at,
  });
  yield* sql.afterCommit(hub.publish({ type: "widget.updated", orgId, widget }));
});
