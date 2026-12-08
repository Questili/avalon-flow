import {
  KIN_SECRET_REQUEST_CARD,
  SecretRequestError,
  type SecretRequestAnswerInput,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { isChatOnly } from "../../auth/chatOnlyConfig.ts";
import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { KinServer } from "../KinServer.ts";
import { KinIdentity } from "./KinIdentity.ts";

const notFound = () => new SecretRequestError({ reason: "not_found" });

/**
 * Who may answer T3's secret card, before T3's `secrets.answerRequest` runs. A company agent's
 * card is answered only by the person it waits on, in their own chat, from their own session:
 * anyone else, the owner included, gets the same "not found" as for a card that doesn't exist.
 * Elsewhere T3's rule stands: a teammate's chat-only session answers nothing.
 */
export const admitSecretAnswer = Effect.fn("KinSecretAnswer.admit")(function* (
  session: AuthenticatedSession,
  input: Pick<SecretRequestAnswerInput, "threadId" | "turnItemId">,
) {
  const chatOnly = isChatOnly(session.scopes);
  const services = Option.flatMap(yield* Effect.serviceOption(KinServer), (kin) => kin.services);
  if (Option.isNone(services)) return chatOnly ? yield* notFound() : undefined;
  const sql = Context.get(services.value, SqlClient.SqlClient);
  const identity = Context.get(services.value, KinIdentity);
  const company = yield* sql`SELECT 1 FROM kin_wakeups WHERE thread_id = ${input.threadId} LIMIT 1`;
  if (company.length === 0) return chatOnly ? yield* notFound() : undefined;
  for (const person of yield* identity.resolve(session)) {
    const rows = yield* sql`SELECT 1 FROM kin_widgets g
      JOIN kin_chat_members m ON m.org_id = g.org_id AND m.chat_id = g.chat_id
        AND m.principal_kind = 'person' AND m.person_id = ${person.personId} AND m.left_at IS NULL
      WHERE g.org_id = ${person.orgId} AND g.widget_id = ${`kin-secret-request:${input.turnItemId}`}
        AND g.type = ${KIN_SECRET_REQUEST_CARD} AND g.closed_at IS NULL
        AND json_extract(g.state_json, '$.threadId') = ${input.threadId}
        AND json_extract(g.state_json, '$.id') = ${input.turnItemId}
        AND EXISTS (SELECT 1 FROM json_each(g.awaiting_json) a WHERE a.value = ${person.personId})
      LIMIT 1`;
    if (rows.length > 0) return;
  }
  return yield* notFound();
}, Effect.mapError(notFound));
