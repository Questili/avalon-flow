import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { tell, untell } from "../bell/bell.ts";
import { MAIL_PRESETS } from "../connections/mailProviders.ts";

/**
 * A person's own mailbox is read when they ask, never by itself to tell them something. The one
 * thing said unasked is that it signed out, as nothing they ask of it works until they sign in.
 */
export const tellSignedOut = Effect.fn("AvalonOwnMailboxes.tellSignedOut")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const over = yield* sql<{ orgId: AvalonOrgId; about: string }>`
    SELECT b.org_id AS "orgId", b.about FROM avalon_connections c
    JOIN avalon_bell b ON b.org_id = c.org_id AND b.person_id = c.person_id
      AND b.about = 'own-mailbox:' || c.connection_id AND b.replaced = 0
    WHERE c.state != 'needs_sign_in' OR c.removed_at IS NOT NULL`;
  for (const one of over) yield* untell(one);
  const signedOut = yield* sql<{
    orgId: AvalonOrgId;
    personId: string;
    about: string;
    since: number;
    name: string;
  }>`
    SELECT c.org_id AS "orgId", c.person_id AS "personId",
      'own-mailbox:' || c.connection_id AS about, c.updated_at AS since,
      COALESCE(c.account_label, c.label) AS name
    FROM avalon_connections c
    JOIN avalon_people p ON p.org_id = c.org_id AND p.person_id = c.person_id
      AND p.removed_at IS NULL
    WHERE c.state = 'needs_sign_in' AND c.removed_at IS NULL AND c.paused_at IS NULL
      AND c.preset IN ${sql.in(MAIL_PRESETS)}
    ORDER BY c.org_id, c.connection_id`;
  for (const { orgId, personId, about, since, name } of signedOut)
    yield* tell({
      orgId,
      personId,
      news: [
        {
          id: `${about}:${since}`,
          about,
          title: `Sign in to ${name} again`,
          line: "Avalon Flow can't read your mailbox until you do. It's in Settings › Connections › Your own mail.",
          to: { _tag: "settings" },
        },
      ],
    });
});

/**
 * Builds before 2027 read own mailboxes hourly. What they left goes as the server starts: a bell
 * row saying a mail may be for the company, and a wake about own mail that quiet hours still hold.
 */
export const retireOwnDigests = Effect.fn("AvalonOwnMailboxes.retireDigests")(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE avalon_bell SET replaced = 1
    WHERE about LIKE 'own-mail-unsure:%' AND replaced = 0`;
  yield* sql`UPDATE avalon_events SET state = 'expired'
    WHERE state = 'queued' AND tag = 'pulse' AND json_valid(json)
      AND json_extract(json, '$.mailDigest') IS NOT NULL
      AND json_extract(json, '$.origin.personId') IS NOT NULL`;
});
