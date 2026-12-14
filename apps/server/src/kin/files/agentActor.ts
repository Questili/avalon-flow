import { KinChatError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import {
  effectiveAudience,
  peopleBehind,
  SHARED_REFUSAL,
  turnAsker,
  turnChat,
} from "../lead/Audience.ts";
import { isOrgPaused } from "../lead/orgState.ts";
import { admitted, type Lead } from "../work/leadWork.ts";
import { KinFiles } from "./KinFiles.ts";
import type { FilesActor } from "./visibility.ts";

export const filesForTurn = Effect.fn("KinFiles.forTurn")(function* (lead: Lead) {
  const files = yield* KinFiles;
  const audience = yield* effectiveAudience(lead);
  const behind = yield* peopleBehind(lead);
  const people = [...new Set([...(behind?.readers ?? []), ...(behind?.askers ?? [])])];
  if (
    behind === undefined ||
    people.length === 0 ||
    (audience === "shared" && people.every((person) => behind.level.has(person)))
  )
    return yield* new KinChatError({ reason: "not_allowed", message: SHARED_REFUSAL });
  const chat = yield* turnChat(lead);
  const actor = {
    _tag: "agent",
    agentId: lead.agentId,
    people,
    wakeupId: lead.wakeupId,
    chatId: chat?.chatId,
  } satisfies FilesActor;
  return { files, actor };
});

export const writeActor = Effect.fn("KinFiles.writeActor")(function* (
  lead: Lead,
  tool: string,
  input: unknown,
) {
  yield* admitted(lead, tool, input);
  const sql = yield* SqlClient.SqlClient;
  const [running] = yield* sql`SELECT 1 FROM kin_wakeups WHERE org_id = ${lead.orgId}
      AND agent_id = ${lead.agentId} AND wakeup_id = ${lead.wakeupId} AND status = 'running'`;
  const forPerson = yield* turnAsker(lead);
  if (running === undefined || forPerson === null || (yield* isOrgPaused(lead.orgId)))
    return yield* new KinChatError({
      reason: "not_allowed",
      message: "Change files only in an active turn for the person who asked.",
    });
  const { actor } = yield* filesForTurn(lead);
  return { ...actor, forPerson };
});
