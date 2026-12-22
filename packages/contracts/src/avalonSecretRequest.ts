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
export const AVALON_SECRET_REQUEST_CARD = "secret_request";

export const AvalonSecretRequestCardState = Schema.Struct({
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
  /** The value's file is deleted when the agent's reply ends, or within a day at the latest. */
  lifetime: Schema.optional(Schema.Literal("reply")),
  /** Avalon Flow uses the value once itself (`avalon_connection_key`); the agent never gets it. */
  use: Schema.optional(
    Schema.Struct({
      kind: Schema.Literal("connection_key"),
      label: TrimmedNonEmptyString,
      /** The one connection the value may become the key of, checked again when it is spent. */
      connectionId: Schema.optional(TrimmedNonEmptyString),
    }),
  ),
  /** Where the request came from when asked after reading outside text (`renderSource`). */
  afterReading: Schema.optional(Schema.String),
});
export type AvalonSecretRequestCardState = typeof AvalonSecretRequestCardState.Type;
