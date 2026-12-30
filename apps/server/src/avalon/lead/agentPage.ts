import type { AvalonAgentId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonAgentPage } from "@t3tools/contracts/avalonLead";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { AvalonTriggerSettings } from "@t3tools/contracts/avalonTriggers";
import { AvalonRecordKey } from "@t3tools/contracts/avalonWork";
import { NonNegativeInt } from "@t3tools/contracts/baseSchemas";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import { connectionAllowsTeammates, liveConnections } from "../connections/ConnectionRows.ts";
import { AVALON_NO_QUIET_HOURS } from "../triggers/quietHours.ts";
import { playbookForSeat } from "../work/playbookSeeds.ts";
import { ownerZone } from "../work/recordRows.ts";
import { type LeadCreator, profileIn, retirable } from "./AvalonLeadProvision.ts";
import * as LeadAccess from "./LeadAccess.ts";
import { turnModel } from "./leadModels.ts";
import { avalonPartFor, setCharacter, wholeCharacter } from "./characters.ts";
import { companyMoney } from "../work/companyProfile.ts";
import { ownerLevelUndoAgentChange } from "./agentChanges.ts";
import { agentChanges } from "./changeRows.ts";
import { AVALON_OWNER_LEVEL, viewerOfPeople } from "../work/teamView.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { docSeenBy } from "../docs/access.ts";
import { agentAfterOutsideSql } from "../docs/docs.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import { holds } from "../people/handoverRows.ts";

const CHARACTER_ORIGIN = STORED_ID.character;
const decodeQuiet = Schema.decodeUnknownOption(
  Schema.fromJsonString(AvalonTriggerSettings.fields.quietHours),
);
const count = (value: number | null | undefined) =>
  NonNegativeInt.make(Math.max(0, Math.round(value ?? 0)));

export const agentCharacterFor = Effect.fn("AvalonAgentPage.character")(function* (input: {
  readonly by: LeadCreator;
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
}) {
  const sql = yield* SqlClient.SqlClient;
  const { lead, by } = yield* retirable(input);
  const { orgId, agentId } = lead;
  const persistence = toPersistenceSqlError("AvalonAgentPage.read");
  const [character] = yield* sql<{ key: string; body: string }>`SELECT r.key, v.body
    FROM avalon_docs r JOIN avalon_doc_versions v ON v.org_id = r.org_id AND v.record_id = r.record_id
    WHERE r.org_id = ${orgId}
      AND r.origin_key = ${`${CHARACTER_ORIGIN}${agentId}`} AND r.state <> 'dropped'
      AND v.version = (SELECT MAX(w.version) FROM avalon_doc_versions w
        WHERE w.org_id = v.org_id AND w.record_id = v.record_id
          AND NOT ${sql.literal(agentAfterOutsideSql("w"))})
    ORDER BY r.key`.pipe(Effect.mapError(persistence));
  const avalon = avalonPartFor(lead.domain, lead.name, yield* companyMoney(orgId));
  return {
    lead,
    by,
    character:
      character === undefined
        ? null
        : {
            key: AvalonRecordKey.make(character.key),
            body: wholeCharacter({ avalon, body: character.body }),
          },
    avalonCharacter: avalon ?? null,
    ownCharacter: character?.body ?? "",
  };
});

/**
 * One agent's page for owner-level people: who it is, what it runs on, its character and what it
 * reaches. The caller is checked as for retiring it; anyone else reads it as not found.
 */
export const ownerLevelAgentPage = Effect.fn("AvalonAgentPage.read")(function* (input: {
  readonly by: LeadCreator;
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
}) {
  const sql = yield* SqlClient.SqlClient;
  const { lead, by, character, avalonCharacter, ownCharacter } = yield* agentCharacterFor(input);
  const { orgId, agentId } = lead;
  const persistence = toPersistenceSqlError("AvalonAgentPage.read");
  const runs = yield* turnModel(orgId, lead.model).pipe(Effect.mapError(persistence));
  const zone = yield* ownerZone(orgId);
  const today = DateTime.makeZonedUnsafe(yield* Clock.currentTimeMillis, { timeZone: zone });
  const monthStart = `${DateTime.formatIsoDate(today).slice(0, 7)}-01`;
  const [used] = yield* sql<{ turns: number | null; tokens: number | null }>`
    SELECT COUNT(DISTINCT CASE WHEN w.kind = 'turn' THEN c.wakeup_id END) AS turns, SUM(c.units) AS tokens
    FROM avalon_budget_charges c
    JOIN avalon_wakeups w ON w.org_id = c.org_id AND w.wakeup_id = c.wakeup_id
    WHERE c.org_id = ${orgId} AND w.agent_id = ${agentId} AND c.day >= ${monthStart}`.pipe(
    Effect.mapError(persistence),
  );
  const [quiet] = yield* sql<{ hours: string }>`SELECT quiet_hours_json AS hours
    FROM avalon_trigger_settings WHERE org_id = ${orgId} ORDER BY org_id`.pipe(
    Effect.mapError(persistence),
  );
  const isOwner = by === null || (yield* ownerLevel(orgId, by));
  const viewer = isOwner ? AVALON_OWNER_LEVEL : viewerOfPeople([by]);
  const seesConnections = isOwner || (yield* holds(orgId, by, "connections"));
  const playbooks = yield* sql<{ key: string; title: string; originKey: string | null }>`
    SELECT r.key, r.title, r.origin_key AS "originKey"
    FROM avalon_docs r WHERE r.org_id = ${orgId}
      AND r.category = 'playbook' AND r.state <> 'dropped'
      AND ${docSeenBy(sql, viewer)}
    ORDER BY r.created_at, r.key`.pipe(Effect.mapError(persistence));
  const connections = yield* liveConnections(orgId).pipe(
    Effect.flatMap(
      Effect.filter((row) =>
        seesConnections || by === null || connectionAllowsTeammates(row)
          ? Effect.succeed(true)
          : holds(orgId, by, "mailbox", row.connectionId),
      ),
    ),
    Effect.mapError(persistence),
  );
  const team = yield* LeadAccess.teamAgent(orgId).pipe(Effect.mapError(persistence));
  return {
    profile: yield* profileIn(lead, by ?? lead.ownerPersonId),
    model: lead.model,
    runsOn: runs.model,
    modelNote: runs.note,
    character,
    avalonCharacter,
    ownCharacter,
    teamAgent: team === agentId,
    usedThisMonth: { turns: count(used?.turns), tokens: count(used?.tokens) },
    quietHours: Option.getOrElse(decodeQuiet(quiet?.hours), () => AVALON_NO_QUIET_HOURS),
    connections: connections.map((row) => ({
      label: row.label,
      account: row.accountLabel,
      paused: row.pausedAt !== null,
    })),
    playbooks: playbooks
      .filter((row) => playbookForSeat(row.originKey, lead.domain))
      .map((row) => ({ key: AvalonRecordKey.make(row.key), title: row.title })),
    changed: yield* agentChanges(viewer, orgId, agentId).pipe(Effect.mapError(persistence)),
  } satisfies AvalonAgentPage;
});

/**
 * Writes the owner's part of an agent's character from its page as a new version of its doc, so
 * History still brings the old one back. The next turn reads it. Checked as for retiring it.
 */
export const ownerLevelSetCharacter = Effect.fn("AvalonAgentPage.setCharacter")(function* (input: {
  readonly by: LeadCreator;
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly body: string;
}) {
  const { lead, by } = yield* retirable(input);
  yield* setCharacter(lead.orgId, lead.agentId, input.body, by ?? undefined);
  return yield* ownerLevelAgentPage(input);
});

/** Puts back one change the agent made (`ownerLevelUndoAgentChange`), checked as its page is. */
export const ownerLevelUndoChange = Effect.fn("AvalonAgentPage.undoChange")(function* (input: {
  readonly by: LeadCreator;
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly seq: number;
}) {
  const { lead, by } = yield* retirable(input);
  const { owner } = yield* AvalonIdentity;
  yield* ownerLevelUndoAgentChange({
    orgId: lead.orgId,
    agentId: lead.agentId,
    seq: input.seq,
    by: by ?? owner.personId,
  });
  return yield* ownerLevelAgentPage(input);
});
