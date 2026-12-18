import {
  KIN_AGENT_INSTRUCTIONS_MAX,
  KinChatError,
  type KinAgentId,
  type KinOrgId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { PersonIdentity } from "../chat/KinIdentity.ts";
import { KinRefreshObserver } from "../chat/KinRefreshHub.ts";

/*
 * A person's own instructions for one agent, on top of its character (`characters.ts`). They are
 * read only in turns that are that person's alone (`mailboxPerson`), and only they read or change
 * them: on the agent's page, or by telling the agent in their own chat (`people_update`).
 */

export const tooLong = new KinChatError({
  reason: "invalid_state",
  message: `Instructions can be up to ${KIN_AGENT_INSTRUCTIONS_MAX} characters, so these weren't saved. Make them shorter.`,
});

/** This person's instructions for this agent and when they were last written; undefined: none. */
export const instructionsOf = Effect.fn("KinAgentInstructions.read")(function* (
  orgId: KinOrgId,
  agentId: string,
  personId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ body: string; updatedAt: number }>`SELECT body,
      updated_at AS "updatedAt" FROM kin_agent_instructions
    WHERE org_id = ${orgId} AND agent_id = ${agentId} AND person_id = ${personId}`;
  return row;
});

/**
 * Writes them whole; "" clears them. With `basedOn` (the `updatedAt` read, 0 for none), nothing
 * is written once they changed since: `moved`.
 */
export const writeInstructions = Effect.fn("KinAgentInstructions.write")(function* (
  orgId: KinOrgId,
  agentId: string,
  personId: string,
  body: string,
  basedOn?: number,
  appendLine?: string,
) {
  const line = appendLine?.trim();
  const sql = yield* SqlClient.SqlClient;
  const written = yield* sql.withTransaction(
    Effect.gen(function* () {
      const current = yield* instructionsOf(orgId, agentId, personId);
      if (basedOn !== undefined && (current?.updatedAt ?? 0) !== basedOn)
        return { outcome: "moved" as const, body: current?.body ?? "" };
      const prior = current?.body ?? "";
      const text =
        line !== undefined && line !== ""
          ? prior.split("\n").includes(line)
            ? prior
            : [prior.trimEnd(), line].filter(Boolean).join("\n")
          : body.trim();
      if (text.length > KIN_AGENT_INSTRUCTIONS_MAX) return yield* tooLong;
      if (prior === text) return { outcome: "unchanged" as const, body: text };
      if (text === "") {
        yield* sql`DELETE FROM kin_agent_instructions
          WHERE org_id = ${orgId} AND agent_id = ${agentId} AND person_id = ${personId}`;
        return { outcome: "cleared" as const, body: "" };
      }
      const now = yield* Clock.currentTimeMillis;
      yield* sql`INSERT INTO kin_agent_instructions (org_id, agent_id, person_id, body, updated_at)
        VALUES (${orgId}, ${agentId}, ${personId}, ${text}, ${now})
        ON CONFLICT (org_id, agent_id, person_id)
        DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at`;
      return { outcome: "saved" as const, body: text };
    }),
  );
  if (written.outcome === "saved" || written.outcome === "cleared")
    yield* (yield* KinRefreshObserver).touch(orgId, "people");
  return written;
});

/** The lines a turn that is this person's alone carries after the character. */
export const instructionsForTurn = (name: string, body: string) =>
  `${name}'s own instructions for you, only in turns that are theirs alone; where they differ from the above, the above wins:\n${body}`;

const notFound = new KinChatError({ reason: "not_found", message: "No such agent." });

/** The caller's own person in `orgId`, and the live agent they name. */
const callerAndAgent = Effect.fn("KinAgentInstructions.caller")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: KinOrgId,
  agentId: KinAgentId,
) {
  const person = people.find((one) => one.orgId === orgId);
  if (person === undefined) return yield* notFound;
  const sql = yield* SqlClient.SqlClient;
  const live = yield* sql`SELECT 1 FROM kin_agents WHERE org_id = ${orgId}
    AND agent_id = ${agentId} AND role = 'lead' AND retired_at IS NULL`;
  if (live.length === 0) return yield* notFound;
  return person.personId;
});

/** The caller's own instructions for an agent, from its page. */
export const ownInstructions = Effect.fn("KinAgentInstructions.own")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: { readonly orgId: KinOrgId; readonly agentId: KinAgentId },
) {
  const personId = yield* callerAndAgent(people, input.orgId, input.agentId);
  const row = yield* instructionsOf(input.orgId, input.agentId, personId);
  return { agentId: input.agentId, body: row?.body ?? "" };
});

/** Saves or clears the caller's own instructions for an agent, from its page. */
export const setOwnInstructions = Effect.fn("KinAgentInstructions.setOwn")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: {
    readonly orgId: KinOrgId;
    readonly agentId: KinAgentId;
    readonly body: string;
    readonly appendLine?: string | undefined;
  },
) {
  const personId = yield* callerAndAgent(people, input.orgId, input.agentId);
  const written = yield* writeInstructions(
    input.orgId,
    input.agentId,
    personId,
    input.body,
    undefined,
    input.appendLine,
  );
  return { agentId: input.agentId, body: written.body };
});
