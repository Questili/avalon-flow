import { AvalonChatError, type AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";

/** Owner-level: the owner or a co-owner, by stored kind. */
export const isOrgOwner = ownerLevel;

export const STOP_REASON = "Stopped by the Avalon Flow stop switch.";
export const AGENTS_STOPPED =
  "All agents are stopped. Nothing was sent. Try again after an owner resumes them.";
export const AGENTS_STOPPED_NOT_DONE =
  "All agents were stopped, so this wasn't done. Ask the agent for it again after you resume.";

/** The stop switch. Paused orgs start no wake-up, worker, dream or routine. */
export const isOrgPaused = Effect.fn("AvalonOrgState.isOrgPaused")(
  function* (orgId: AvalonOrgId) {
    const sql = yield* SqlClient.SqlClient;
    const rows =
      yield* sql`SELECT 1 FROM avalon_org_state WHERE org_id = ${orgId} AND paused = 1 ORDER BY org_id`;
    return rows.length > 0;
  },
  Effect.mapError(toPersistenceSqlError("AvalonOrgState.isOrgPaused")),
);

/** Refuses a tap or send while the company stop switch is on, leaving waiting cards open. */
export const requireAgentsOn = Effect.fnUntraced(function* (
  orgId: AvalonOrgId,
  message: string = AGENTS_STOPPED,
) {
  const paused = yield* isOrgPaused(orgId).pipe(
    Effect.tapError((cause) => Effect.logWarning("Avalon stop check failed", { orgId, cause })),
    Effect.mapError(
      () => new AvalonChatError({ reason: "unavailable", message: "Avalon Flow is unavailable." }),
    ),
  );
  if (paused) return yield* new AvalonChatError({ reason: "unavailable", message });
});
