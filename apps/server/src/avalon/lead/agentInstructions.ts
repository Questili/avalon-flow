import {
  AVALON_AGENT_INSTRUCTIONS_MAX,
  AvalonChatError,
  type AvalonAgentId,
  type AvalonAgentInstructionsAppendLineInput,
  type AvalonAgentInstructionsSetInput,
  type AvalonOrgId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";

/*
 * A person's own instructions for one agent, on top of its character (`characters.ts`). They are
 * read only in turns that are that person's alone (`mailboxPerson`), and only they read or change
 * them: on the agent's page, or by telling the agent in their own chat (`people_update`).
 */

export const tooLong = new AvalonChatError({
  reason: "invalid_state",
  message: `Instructions can be up to ${AVALON_AGENT_INSTRUCTIONS_MAX} characters, so these weren't saved. Make them shorter.`,
});

/** This person's instructions for this agent and when they were last written; undefined: none. */
export const instructionsOf = Effect.fn("AvalonAgentInstructions.read")(function* (
  orgId: AvalonOrgId,
  agentId: string,
  personId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ body: string; updatedAt: number }>`SELECT body,
      updated_at AS "updatedAt" FROM avalon_agent_instructions
    WHERE org_id = ${orgId} AND agent_id = ${agentId} AND person_id = ${personId}`;
  return row;
});

/**
 * Writes them whole; "" clears them. With `basedOn` (the `updatedAt` read, 0 for none), nothing
 * is written once they changed since: `moved`.
 */
export const writeInstructions = Effect.fn("AvalonAgentInstructions.write")(function* (
  orgId: AvalonOrgId,
  agentId: string,
  personId: string,
  body: string | { readonly line: string },
  basedOn?: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const written = yield* sql.withTransaction(
    Effect.gen(function* () {
      const current = yield* instructionsOf(orgId, agentId, personId);
      if (basedOn !== undefined && (current?.updatedAt ?? 0) !== basedOn)
        return { outcome: "moved" as const, body: current?.body ?? "" };
      const prior = current?.body ?? "";
      const text =
        typeof body === "string"
          ? body.trim()
          : prior.split("\n").includes(body.line)
            ? prior
            : [prior.trimEnd(), body.line].filter(Boolean).join("\n");
      if (text.length > AVALON_AGENT_INSTRUCTIONS_MAX) return yield* tooLong;
      if (prior === text) return { outcome: "unchanged" as const, body: text };
      if (text === "") {
        yield* sql`DELETE FROM avalon_agent_instructions
          WHERE org_id = ${orgId} AND agent_id = ${agentId} AND person_id = ${personId}`;
        return { outcome: "cleared" as const, body: "" };
      }
      const now = yield* Clock.currentTimeMillis;
      yield* sql`INSERT INTO avalon_agent_instructions (org_id, agent_id, person_id, body, updated_at)
        VALUES (${orgId}, ${agentId}, ${personId}, ${text}, ${now})
        ON CONFLICT (org_id, agent_id, person_id)
        DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at`;
      return { outcome: "saved" as const, body: text };
    }),
  );
  if (written.outcome === "saved" || written.outcome === "cleared")
    yield* (yield* AvalonRefreshObserver).touch(orgId, "people");
  return written;
});

/** The lines a turn that is this person's alone carries after the character. */
export const instructionsForTurn = (name: string, body: string) =>
  `${name}'s own instructions for you, only in turns that are theirs alone; where they differ from the above, the above wins:\n${body}`;

const notFound = new AvalonChatError({ reason: "not_found", message: "No such agent." });

/** The caller's own person in `orgId`, and the live agent they name. */
const callerAndAgent = Effect.fn("AvalonAgentInstructions.caller")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: AvalonOrgId,
  agentId: AvalonAgentId,
) {
  const person = people.find((one) => one.orgId === orgId);
  if (person === undefined) return yield* notFound;
  const sql = yield* SqlClient.SqlClient;
  const live = yield* sql`SELECT 1 FROM avalon_agents WHERE org_id = ${orgId}
    AND agent_id = ${agentId} AND role = 'lead' AND retired_at IS NULL`;
  if (live.length === 0) return yield* notFound;
  return person.personId;
});

/** The caller's own instructions for an agent, from its page. */
export const ownInstructions = Effect.fn("AvalonAgentInstructions.own")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: { readonly orgId: AvalonOrgId; readonly agentId: AvalonAgentId },
) {
  const personId = yield* callerAndAgent(people, input.orgId, input.agentId);
  const row = yield* instructionsOf(input.orgId, input.agentId, personId);
  return { agentId: input.agentId, body: row?.body ?? "" };
});

/** Replace, clear, or append to the caller's own instructions for this agent. */
export const setOwnInstructions = Effect.fn("AvalonAgentInstructions.setOwn")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonAgentInstructionsSetInput | AvalonAgentInstructionsAppendLineInput,
) {
  const personId = yield* callerAndAgent(people, input.orgId, input.agentId);
  const written = yield* writeInstructions(
    input.orgId,
    input.agentId,
    personId,
    "body" in input ? input.body : input,
  );
  return { agentId: input.agentId, body: written.body };
});
