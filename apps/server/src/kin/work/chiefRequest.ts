import {
  kinCharacterSeat,
  type KinAgentId,
  type KinOrgId,
  type KinPersonId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { chatAsker } from "../lead/Audience.ts";
import { directKey } from "../lead/LeadAccess.ts";
import { turnAllTypedByPerson } from "../lead/OutsideContent.ts";

// A schedule can have an asker too. Creating a Space or changing a team layout needs a
// fresh, first-party request in this person's direct conversation with the Chief. What the turn
// reads for it, such as a sheet they attached, may come from outside: only their tap makes it live.
export const chiefRequest = Effect.fn("Kin.chiefRequest")(function* (
  turn: { readonly orgId: KinOrgId; readonly agentId: KinAgentId; readonly wakeupId: string },
  personId: KinPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ domain: string }>`SELECT l.domain FROM kin_leads l
    JOIN kin_agents a ON a.org_id=l.org_id AND a.agent_id=l.agent_id
    JOIN kin_wakeups w ON w.org_id=l.org_id AND w.agent_id=l.agent_id
    JOIN kin_chats c ON c.org_id=l.org_id AND c.direct_key=${directKey(personId, turn.agentId)}
    WHERE l.org_id=${turn.orgId} AND l.agent_id=${turn.agentId} AND a.retired_at IS NULL
      AND w.wakeup_id=${turn.wakeupId} AND w.status='running'
      AND c.kind='direct' AND c.archived_at IS NULL
      AND EXISTS (SELECT 1 FROM kin_chat_members m WHERE m.org_id=c.org_id
        AND m.chat_id=c.chat_id AND m.person_id=${personId} AND m.left_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM kin_events e WHERE e.org_id=w.org_id AND e.wakeup_id=w.wakeup_id
        AND (e.agent_id IS NOT w.agent_id OR json_extract(e.json,'$.chatId') IS NOT c.chat_id))`;
  return (
    row !== undefined &&
    kinCharacterSeat(row.domain) === "chief-of-staff" &&
    (yield* turnAllTypedByPerson(turn)) &&
    (yield* chatAsker(turn)) === personId
  );
});
