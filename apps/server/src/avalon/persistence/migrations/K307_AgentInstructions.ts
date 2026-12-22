import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// One person's own instructions for one agent (`lead/agentInstructions.ts`). Not a doc: every doc
// is open to the owner level in Files and search, and these are read by that one person alone.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_agent_instructions (
    org_id TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    person_id TEXT NOT NULL,
    body TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (org_id, agent_id, person_id)
  )`;
});
