import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { turnAsker } from "../lead/Audience.ts";
import { isOrgPaused } from "../lead/orgState.ts";
import { admitted, type Lead } from "../work/leadWork.ts";
import { filesForTurn } from "./turnFiles.ts";

export const writeActor = Effect.fn("AvalonFiles.writeActor")(function* (
  lead: Lead,
  tool: string,
  input: unknown,
) {
  yield* admitted(lead, tool, input);
  const sql = yield* SqlClient.SqlClient;
  const [running] = yield* sql`SELECT 1 FROM avalon_wakeups WHERE org_id = ${lead.orgId}
      AND agent_id = ${lead.agentId} AND wakeup_id = ${lead.wakeupId} AND status = 'running'`;
  const forPerson = yield* turnAsker(lead);
  if (running === undefined || forPerson === null || (yield* isOrgPaused(lead.orgId)))
    return yield* new AvalonChatError({
      reason: "not_allowed",
      message: "Change files only in an active turn for the person who asked.",
    });
  const { actor } = yield* filesForTurn(lead);
  return { ...actor, forPerson };
});
