import * as Schema from "effect/Schema";

import { ThreadId, TrimmedNonEmptyString, TurnItemId } from "./baseSchemas.ts";
import {
  OrchestrationV2SecretRequestDelivery,
  OrchestrationV2SecretRequestField,
  OrchestrationV2SecretRequestStatus,
} from "./orchestrationV2.ts";

/**
 * A company chat's pointer to T3's own secret request (`request_secret`): the card T3 draws,
 * answered through T3's own answer RPC. It holds what the request shows, never the value.
 */
export const KIN_SECRET_REQUEST_CARD = "secret_request";

export const KinSecretRequestCardState = Schema.Struct({
  type: Schema.Literal("secret_request"),
  threadId: ThreadId,
  id: TurnItemId,
  label: TrimmedNonEmptyString,
  reason: Schema.String,
  url: Schema.optional(Schema.String),
  placeholder: Schema.optional(Schema.String),
  delivery: Schema.optional(OrchestrationV2SecretRequestDelivery),
  fields: Schema.optional(Schema.Array(OrchestrationV2SecretRequestField)),
  secretStatus: OrchestrationV2SecretRequestStatus,
  /** The value is deleted when the agent's reply ends; an older server keeps T3's 24 hours. */
  lifetime: Schema.optional(Schema.Literal("reply")),
});
export type KinSecretRequestCardState = typeof KinSecretRequestCardState.Type;
