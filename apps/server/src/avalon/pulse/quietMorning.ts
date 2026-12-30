import type { AvalonChatId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonEventId } from "@t3tools/contracts/avalonLead";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { briefLinesForChat } from "../spaceEngine/brief/index.ts";

/**
 * Whether a morning check-in was given nothing beside its gathered facts (`morningQuiet`): no pulse
 * fact, left line, outside news or week's figures, nothing still waiting on anyone in its chat, and
 * no Space line of Avalon's. The runner asks as the turn is built, the reply bridge again as it sends.
 */
export const nothingElseToTell = Effect.fn("AvalonQuietMorning.nothingElseToTell")(
  function* (input: {
    readonly orgId: AvalonOrgId;
    readonly eventId: AvalonEventId;
    readonly chatId: AvalonChatId;
    readonly now: number;
  }) {
    const sql = yield* SqlClient.SqlClient;
    const found = yield* sql`SELECT 1 FROM avalon_events e
      WHERE e.org_id = ${input.orgId} AND e.event_id = ${input.eventId}
        AND (json_array_length(e.json, '$.outside') > 0
          OR json_extract(e.json, '$.outsideNotListed') > 0
          OR json_array_length(e.json, '$.factKeys') > 0
          OR json_extract(e.json, '$.checkIn.figures') = 1
          OR EXISTS (SELECT 1 FROM avalon_pulse_told t
            WHERE t.org_id = e.org_id AND t.event_id = e.event_id))
      UNION ALL
      SELECT 1 FROM avalon_waiting w WHERE w.org_id = ${input.orgId} AND w.resolved_at IS NULL
        AND w.person_id IN (SELECT person_id FROM avalon_chat_members
          WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId}
            AND person_id IS NOT NULL AND left_at IS NULL)
      LIMIT 1`;
    return found.length === 0 && (yield* briefLinesForChat(input)).length === 0;
  },
);
