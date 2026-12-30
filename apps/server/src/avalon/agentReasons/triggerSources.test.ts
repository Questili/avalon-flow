import { assert, it } from "@effect/vitest";
import { AvalonChatId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as AvalonWhy from "./AvalonWhy.ts";

const database = makeMigratedSqliteLayer();

it.effect("shows why a company mail rule did not start without revealing a personal mailbox", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const orgId = AvalonOrgId.make("fixture");
    const chatId = AvalonChatId.make("office");
    yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Fixture', '1970-01-01')`;
    yield* sql`INSERT INTO avalon_people (org_id, person_id, handle, display_name, created_at)
      VALUES (${orgId}, 'dev', 'dev', 'Dev', '1970-01-01')`;
    for (const [box, person, rowId] of [
      ["company", null, "arr_company"],
      ["personal", "dev", "arr_personal"],
    ] as const) {
      yield* sql`INSERT INTO avalon_connections (org_id, connection_id, label, kind, url_host, auth, reach,
        state, created_at, updated_at, person_id)
        VALUES (${orgId}, ${box}, 'Invented mailbox', 'builtin', 'example.test', 'none', 'closed', 'active',
        0, 0, ${person})`;
      yield* sql`INSERT INTO avalon_mail_rules (org_id, rule_id, connection_id, match_json, what, agent_id,
        chat_id, said_by, source_event, content_sha256, state, monthly_cap, created_at, updated_at)
        VALUES (${orgId}, ${box}, ${box}, '{}', 'Invented private rule wording', 'lead', ${chatId},
        'dev', 'seed', 'hash', 'on', 1, 0, 0)`;
      yield* sql`INSERT INTO avalon_arrivals (org_id, arrival_id, connection_id, message_id, from_address,
        noticed_at, state, rule_id, rule_state, rule_held_at)
        VALUES (${orgId}, ${rowId}, ${box}, 'raw-provider-id', 'sender@example.test', 0, 'new',
        ${box}, 'held_cap', 0)`;
    }
    const diagnostics = yield* AvalonWhy.AvalonWhy.pipe(Effect.provide(AvalonWhy.layer));
    const page = yield* diagnostics.triggers({ orgId, chatId });
    assert.deepStrictEqual(
      page.entries.map(({ id, code }) => [id, code]),
      [["arr_company", "mail_rule_limit"]],
    );
    assert.notInclude(JSON.stringify(page), "sender@example.test");
  }).pipe(Effect.provide(database)),
);
