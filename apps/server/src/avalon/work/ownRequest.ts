import {
  type AvalonAgentId,
  type AvalonOrgId,
  AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { chatAsker } from "../lead/Audience.ts";
import { directKey } from "../lead/LeadAccess.ts";
import { turnAskedBy } from "../lead/OutsideContent.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import { CardPlan } from "../widgets/cardPlans.ts";

type Turn = {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly wakeupId: string;
};

/** Whether this turn is running, and all that woke it is in this person's own chat with this agent. */
const inOwnChat = Effect.fn("Avalon.inOwnChat")(function* (turn: Turn, personId: AvalonPersonId) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ one: number }>`SELECT 1 AS one FROM avalon_leads l
    JOIN avalon_agents a ON a.org_id=l.org_id AND a.agent_id=l.agent_id
    JOIN avalon_wakeups w ON w.org_id=l.org_id AND w.agent_id=l.agent_id
    JOIN avalon_chats c ON c.org_id=l.org_id AND c.direct_key=${directKey(personId, turn.agentId)}
    WHERE l.org_id=${turn.orgId} AND l.agent_id=${turn.agentId} AND a.retired_at IS NULL
      AND w.wakeup_id=${turn.wakeupId} AND w.status='running'
      AND c.kind='direct' AND c.archived_at IS NULL
      AND EXISTS (SELECT 1 FROM avalon_chat_members m WHERE m.org_id=c.org_id
        AND m.chat_id=c.chat_id AND m.person_id=${personId} AND m.left_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM avalon_events e WHERE e.org_id=w.org_id AND e.wakeup_id=w.wakeup_id
        AND (e.agent_id IS NOT w.agent_id OR json_extract(e.json,'$.chatId') IS NOT c.chat_id))`;
  return row !== undefined;
});

// A schedule can have an asker too. Creating a Space or changing a team layout needs a
// fresh, first-party request in this person's direct conversation with one agent. What the turn
// reads for it, such as a sheet they attached, may come from outside: only their tap makes it live.
export const ownRequest = Effect.fn("Avalon.ownRequest")(function* (
  turn: Turn,
  personId: AvalonPersonId,
) {
  return (
    (yield* inOwnChat(turn, personId)) &&
    (yield* turnAskedBy(turn, personId)) &&
    (yield* chatAsker(turn)) === personId
  );
});

const decodePlan = Schema.decodeUnknownOption(Schema.fromJsonString(CardPlan));

/**
 * The changes to a Space an owner said yes to with the taps that alone woke this turn, each only the
 * parts its card named (`space.build`): that yes is their ask for them. Undefined when anything else
 * woke it too, when whoever tapped is no owner now, and for a yes that was typed.
 */
export const tappedBuilds = Effect.fn("Avalon.tappedBuilds")(function* (turn: Turn) {
  const sql = yield* SqlClient.SqlClient;
  const events = yield* sql<{
    personId: string | null;
    button: string | null;
    plan: string | null;
  }>`SELECT CASE WHEN a.ending = 'answered' AND json_extract(e.json, '$.origin') IS NULL
        THEN json_extract(a.answer_json, '$.personId') END AS "personId",
      json_extract(a.answer_json, '$.button') AS button, p.plan_json AS plan
    FROM avalon_events e
    LEFT JOIN avalon_asks a ON a.org_id = e.org_id AND a.agent_id = e.agent_id
      AND e.tag = 'deferral.due' AND json_extract(e.json, '$.subject.type') = 'ask'
      AND a.ask_id = json_extract(e.json, '$.subject.askId')
    -- Only an answer that ran its card's action has an outcome.
    LEFT JOIN avalon_card_plans p ON p.org_id = a.org_id AND p.widget_id = a.widget_id
      AND json_extract(a.answer_json, '$.outcome') IS NOT NULL
    WHERE e.org_id = ${turn.orgId} AND e.wakeup_id = ${turn.wakeupId}`;
  const [person] = new Set(events.map((one) => one.personId));
  if (person == null || events.some((one) => one.personId !== person)) return undefined;
  const builds = events.flatMap(({ plan, button }) => {
    const read = plan === null ? undefined : Option.getOrUndefined(decodePlan(plan));
    return read?.kind === "space_build" &&
      read.button === button &&
      read.draw.agentId === turn.agentId
      ? [{ space: read.space, places: read.places }]
      : [];
  });
  const personId = AvalonPersonId.make(person);
  if (builds.length === 0 || !(yield* ownerLevel(turn.orgId, personId))) return undefined;
  return (yield* inOwnChat(turn, personId)) ? { personId, builds } : undefined;
});
