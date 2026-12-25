import type { AvalonChoiceOutcome, AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { SpaceMailPlan } from "../../widgets/cardPlans.ts";

/** What the card about a sender (`offerMail.ts`) says and keeps, apart from what looks for one. */

export const ensureOffers = Effect.fn("SpaceFeeds.ensureOffers")(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_mail_offers (
    org_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    address TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('looked', 'asked', 'no')),
    looked_to INTEGER NOT NULL,
    looked_at INTEGER NOT NULL,
    looked_for TEXT NOT NULL,
    tried_day TEXT,
    card_day TEXT,
    widget_id TEXT,
    PRIMARY KEY (org_id, kind, address)
  ) STRICT, WITHOUT ROWID`;
});

/** The question says what a yes does, so only the No has more to say. */
export const offerShown = ({ on }: Pick<SpaceMailPlan, "on">) =>
  on ? { label: "Turn on", line: "" } : { label: "No", line: "Never asks about this sender again" };

/** A feed answers the card, but for one an owner set up by hand and nobody asked about its balance. */
export const feedAnswers = (sql: SqlClient.SqlClient) =>
  sql`(f.state <> 'on' OR f.wordings IS NOT NULL)`;

/** Whether this card still asks something: nobody answered it or set that mail up meanwhile. */
export const offerWaits = Effect.fn("SpaceFeeds.offerWaits")(function* (
  orgId: AvalonOrgId,
  { plan }: Pick<SpaceMailPlan, "plan">,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ widgetId: string | null }>`SELECT widget_id AS "widgetId"
    FROM avalon_engine_mail_offers o WHERE org_id = ${orgId} AND kind = ${plan.kind}
      AND address = ${plan.address} AND state = 'asked'
      AND NOT EXISTS (SELECT 1 FROM avalon_engine_feeds f WHERE f.org_id = o.org_id
        AND f.address = o.address AND f.person_id IS NULL AND ${feedAnswers(sql)}
        AND json_extract(f.plan_json, '$.kind') = o.kind)`;
  return row;
});

export const refuseOffer = Effect.fn("SpaceFeeds.refuseOffer")(function* (
  orgId: AvalonOrgId,
  { plan }: Pick<SpaceMailPlan, "plan">,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE avalon_engine_mail_offers SET state = 'no' WHERE org_id = ${orgId}
    AND kind = ${plan.kind} AND address = ${plan.address}`;
  return {
    title: "Not turned on",
    text: `You won't be asked about ${plan.address} again.`,
  } satisfies AvalonChoiceOutcome;
});
