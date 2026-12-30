import { AVALON_SECRET_REQUEST_CARD } from "@t3tools/contracts/avalonSecretRequest";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import {
  SecretRequestError,
  type SecretRequestAnswerInput,
} from "@t3tools/contracts/secretRequest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { isChatOnly } from "../../auth/chatOnlyConfig.ts";
import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { AvalonServer } from "../AvalonServer.ts";
import { AvalonIdentity } from "./AvalonIdentity.ts";

const notFound = () => new SecretRequestError({ reason: "not_found" });

/**
 * Who may answer T3's secret card, before T3's `secrets.answerRequest` runs. A company agent's
 * card is answered only by the person it waits on, in their own chat, from their own session:
 * anyone else, the owner included, gets the same "not found" as for a card that doesn't exist.
 * Elsewhere T3's rule stands: a teammate's chat-only session answers nothing.
 */
export const admitSecretAnswer = Effect.fn("AvalonSecretAnswer.admit")(function* (
  session: AuthenticatedSession,
  input: Pick<SecretRequestAnswerInput, "threadId" | "turnItemId">,
) {
  const chatOnly = isChatOnly(session.scopes);
  const services = Option.flatMap(
    yield* Effect.serviceOption(AvalonServer),
    (avalon) => avalon.services,
  );
  if (Option.isNone(services)) return chatOnly ? yield* notFound() : undefined;
  const sql = Context.get(services.value, SqlClient.SqlClient);
  const identity = Context.get(services.value, AvalonIdentity);
  const company =
    yield* sql`SELECT 1 FROM avalon_wakeups WHERE thread_id = ${input.threadId} LIMIT 1`;
  if (company.length === 0) return chatOnly ? yield* notFound() : undefined;
  for (const person of yield* identity.resolve(session)) {
    const rows = yield* sql`SELECT 1 FROM avalon_widgets g
      JOIN avalon_chat_members m ON m.org_id = g.org_id AND m.chat_id = g.chat_id
        AND m.principal_kind = 'person' AND m.person_id = ${person.personId} AND m.left_at IS NULL
      WHERE g.org_id = ${person.orgId} AND g.widget_id = ${`${STORED_ID.secretRequest}${input.turnItemId}`}
        AND g.type = ${AVALON_SECRET_REQUEST_CARD} AND g.closed_at IS NULL
        AND json_extract(g.state_json, '$.threadId') = ${input.threadId}
        AND json_extract(g.state_json, '$.id') = ${input.turnItemId}
        AND EXISTS (SELECT 1 FROM json_each(g.awaiting_json) a WHERE a.value = ${person.personId})
      LIMIT 1`;
    if (rows.length > 0) return;
  }
  return yield* notFound();
}, Effect.mapError(notFound));
