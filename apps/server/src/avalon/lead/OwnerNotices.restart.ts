import type { AvalonAgentId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AVALON_TEXT_LOCALE } from "@t3tools/contracts/avalonWhen";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { DAY_MS } from "../durations.ts";
import * as Status from "../host/statusRows.ts";

const Affected = Schema.fromJsonString(
  Schema.Struct({ agents: Schema.Array(Schema.String), people: Schema.Array(Schema.String) }),
);
const encodeAffected = Schema.encodeEffect(Affected);
const decodeAffected = Schema.decodeUnknownOption(Affected);
const list = new Intl.ListFormat(AVALON_TEXT_LOCALE);
const names = (values: ReadonlyArray<string>) =>
  [...new Set(values.map((name) => name.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ")))].toSorted();

export const recordInterruptedWrites = Effect.fn("AvalonMemoryRecovery.recordInterruptedWrites")(
  function* (
    orgId: AvalonOrgId,
    agentId: AvalonAgentId,
    wakeupId: string | undefined,
    now: number,
  ) {
    const sql = yield* SqlClient.SqlClient;
    const [prior] = yield* sql<{ episode: string }>`SELECT episode FROM avalon_host_status
      WHERE org_id = ${orgId} AND area = 'memory_writes' AND source = 'restarted-write'
        AND state = 'needs_attention' AND checked_at > ${now - DAY_MS}`;
    const affected = Option.getOrElse(decodeAffected(prior?.episode), () => ({
      agents: [],
      people: [],
    }));
    const [agent] = yield* sql<{ name: string }>`SELECT COALESCE(l.name, a.display_name) AS name
      FROM avalon_agents a LEFT JOIN avalon_leads l ON l.org_id = a.org_id AND l.agent_id = a.agent_id
      WHERE a.org_id = ${orgId} AND a.agent_id = ${agentId}`;
    const people =
      wakeupId === undefined
        ? []
        : yield* sql<{ name: string }>`SELECT DISTINCT p.display_name AS name
          FROM avalon_wakeups w, json_each(w.event_ids) j
          JOIN avalon_events e ON e.org_id = w.org_id AND e.agent_id = w.agent_id AND e.event_id = j.value
          JOIN avalon_people p ON p.org_id = w.org_id
            AND p.person_id = json_extract(e.json, '$.provenance.personId')
          WHERE w.org_id = ${orgId} AND w.agent_id = ${agentId} AND w.wakeup_id = ${wakeupId}
            AND json_extract(e.json, '$.provenance._tag') = 'human'`;
    const agents = names([...affected.agents, agent?.name ?? "an agent"]);
    const requesters = names([...affected.people, ...people.map(({ name }) => name)]);
    const sentence = `Avalon Flow restarted before ${list.format(agents)} finished saving memory${requesters.length === 0 ? "." : ` for ${list.format(requesters)}.`}`;
    const action = `Tell ${list.format(agents)} again if what they noted still matters.`;
    yield* Status.record(
      orgId,
      "memory_writes",
      { state: "needs_attention", sentence, action },
      {
        source: "restarted-write",
        episode: yield* encodeAffected({ agents, people: requesters }),
        at: now,
      },
    );
    return `${sentence} ${action}`;
  },
);
