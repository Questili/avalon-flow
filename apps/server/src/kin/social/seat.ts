import type { KinAgentId, KinOrgId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { effectiveAudience } from "../lead/Audience.ts";
import { isScopedOwnerWakeThread } from "../lead/sessionAudience.ts";

/** A remit that includes social media: the agents that get Social's tools and section. */
export const isSocialDomain = (domain: string) => /^(social|marketing|content|brand)/.test(domain);

/** Social's owner threads carry its tools; drafting is also listed in personal lead chats. */
export const socialSeatThread = Effect.fn("KinSocial.seatThread")(
  function* (threadId: ThreadId, drafting = false) {
    const sql = yield* SqlClient.SqlClient;
    const owners = isScopedOwnerWakeThread(threadId);
    const [row] = yield* sql<{
      domain: string;
      ownerThread: number;
      directDraft: number;
      orgId: KinOrgId;
      agentId: KinAgentId;
      wakeupId: string | null;
    }>`
      SELECT l.domain, (${owners} OR t.chat_id IS NULL) AS "ownerThread",
        t.org_id AS "orgId", t.agent_id AS "agentId",
        (SELECT w.wakeup_id FROM kin_wakeups w WHERE w.org_id = t.org_id
          AND w.agent_id = t.agent_id AND w.thread_id = t.thread_id AND w.status = 'running'
          ORDER BY w.started_at DESC, w.wakeup_id LIMIT 1) AS "wakeupId",
        (${drafting} AND EXISTS (
          SELECT 1 FROM kin_chats c WHERE c.org_id = t.org_id AND c.chat_id = t.chat_id
            AND c.kind = 'direct' AND c.archived_at IS NULL
            AND substr(c.direct_key, -(length(t.agent_id) + 1)) = ':' || t.agent_id
        )) AS "directDraft"
      FROM kin_agent_threads t JOIN kin_leads l ON l.org_id = t.org_id AND l.agent_id = t.agent_id
      WHERE t.thread_id = ${threadId} AND t.ended_at IS NULL
      ORDER BY t.thread_id LIMIT 1`;
    if (row === undefined) return false;
    if (row.directDraft === 1) return true;
    if (!isSocialDomain(row.domain)) return false;
    return (
      row.ownerThread === 1 ||
      (row.wakeupId !== null &&
        (yield* effectiveAudience({ ...row, wakeupId: row.wakeupId })) === "owner_only")
    );
  },
  Effect.orElseSucceed(() => false),
);
