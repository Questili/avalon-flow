import * as Schema from "effect/Schema";

import { KinPersonId } from "./kinChat.ts";
import { CanonicalUtcTimestamp } from "./kinLead.ts";

export const KIN_REPLAY_STATE_ROUTE = "/api/kin/replay/state";
export const KinReplayState = Schema.Struct({
  sealed: Schema.Literal(true),
  takenAt: CanonicalUtcTimestamp,
  person: Schema.NullOr(Schema.Struct({ personId: KinPersonId, displayName: Schema.String })),
});
export type KinReplayState = typeof KinReplayState.Type;
