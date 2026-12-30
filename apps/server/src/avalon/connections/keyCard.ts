import {
  AvalonChatError,
  type AvalonOrgId,
  type AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import { AVALON_SECRET_REQUEST_CARD } from "@t3tools/contracts/avalonSecretRequest";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as SqlClient from "effect/sql/SqlClient";

import type { McpInvocationScope } from "../../mcp/McpInvocationContext.ts";
import { OrchestratorMcpService } from "../../mcp/OrchestratorMcpService.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import { SecretRequests } from "../../secrets/SecretRequests.ts";
import type { AvalonKeyAsk } from "./ConnectionsService.ts";
import { markAsked } from "./keyCardUses.ts";

const unusable = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const UNTIED =
  "The key wasn't used: it couldn't be tied to the card asked in this chat in this reply. Ask again.";

/**
 * Spends a one-use secret ref from a key card, only for the card asked in this turn while it still
 * runs, in this person's own direct chat, for this connection. T3's store gives the value once.
 */
export const spendKeyRef = Effect.fn("AvalonKeyCard.spend")(function* (input: {
  readonly turn: { readonly orgId: AvalonOrgId; readonly wakeupId: string };
  readonly person: AvalonPersonId;
  readonly threadId: ThreadId;
  readonly label: string;
  readonly connectionId: string;
  readonly ref: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const secrets = yield* SecretRequests;
  const threads = yield* ThreadManagementService;
  const cards = yield* sql<{ itemId: string }>`
    SELECT json_extract(g.state_json, '$.id') AS "itemId" FROM avalon_widgets g
    JOIN avalon_messages m ON m.org_id = g.org_id AND m.message_id = g.widget_id
    JOIN avalon_chats c ON c.org_id = g.org_id AND c.chat_id = g.chat_id AND c.kind = 'direct'
    JOIN avalon_wakeups w ON w.org_id = g.org_id AND w.wakeup_id = m.source_wakeup_id
      AND w.status = 'running' AND w.aborted_at IS NULL
    WHERE g.org_id = ${input.turn.orgId} AND g.type = ${AVALON_SECRET_REQUEST_CARD}
      AND m.source_wakeup_id = ${input.turn.wakeupId}
      AND json_extract(g.state_json, '$.threadId') = ${input.threadId}
      AND json_extract(g.state_json, '$.use.kind') = 'connection_key'
      AND json_extract(g.state_json, '$.use.label') = ${input.label}
      AND json_extract(g.state_json, '$.use.connectionId') = ${input.connectionId}
      AND (SELECT COUNT(*) FROM avalon_chat_members p WHERE p.org_id = g.org_id
        AND p.chat_id = g.chat_id AND p.principal_kind = 'person' AND p.left_at IS NULL) = 1
      AND EXISTS (SELECT 1 FROM avalon_chat_members p WHERE p.org_id = g.org_id
        AND p.chat_id = g.chat_id AND p.principal_kind = 'person' AND p.left_at IS NULL
        AND p.person_id = ${input.person})`;
  let tied = false;
  for (const card of cards) {
    const ref = yield* secrets.savedRef({ threadId: input.threadId, turnItemId: card.itemId });
    if (Option.contains(ref, input.ref)) tied = true;
  }
  if (!tied) return yield* unusable(UNTIED);
  const records = yield* threads
    .getThreadRecords(input.threadId, ["turnItems"], {
      turnItemTypes: ["secret_request"],
      messageRoles: [],
    })
    .pipe(Effect.mapError(() => unusable(UNTIED)));
  const value = yield* secrets
    .consume({ ref: input.ref as never, projectId: records.thread.projectId })
    .pipe(
      Effect.mapError(() =>
        unusable("The key wasn't used: it was used already or has expired. Ask again."),
      ),
    );
  return Redacted.make(value);
});

/** Asks on T3's own card with a one-use ref, then spends it at once: the agent never holds it. */
export const askKeyOnCard = Effect.fn("AvalonKeyCard.ask")(
  function* (scope: McpInvocationScope, input: Parameters<AvalonKeyAsk>[0]) {
    const thread = scope.thread;
    if (thread === undefined) return yield* unusable(UNTIED);
    const orchestrator = yield* OrchestratorMcpService;
    const label = `${input.label} key`;
    const reason =
      input.afterReading === undefined
        ? input.reason
        : `Requested after reading ${input.afterReading}.\n\n${input.reason}`;
    const release = markAsked(
      thread.threadId,
      label,
      { kind: "connection_key", label: input.label, connectionId: input.connectionId },
      input.person,
      input.afterReading,
    );
    // Held until the ref is spent, so the answered card the bridge draws still names its use.
    return yield* Effect.gen(function* () {
      const result = yield* orchestrator
        .requestSecret(scope, { label, reason })
        .pipe(Effect.mapError((error) => unusable(error.message)));
      if (result.status !== "saved")
        return { _tag: "unsaved" as const, status: result.status, note: result.note };
      if (!("secretRef" in result)) return yield* unusable(UNTIED);
      const value = yield* spendKeyRef({
        turn: input.turn,
        person: input.person,
        threadId: thread.threadId,
        label: input.label,
        connectionId: input.connectionId,
        ref: result.secretRef,
      });
      return { _tag: "value" as const, key: value };
    }).pipe(Effect.ensuring(Effect.sync(release)));
  },
  Effect.catchTags({ SqlError: () => Effect.fail(unusable(UNTIED)) }),
);
