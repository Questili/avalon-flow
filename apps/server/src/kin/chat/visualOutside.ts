import { KinChatError, type KinOrgId, type KinVisualOutsideInput } from "@t3tools/contracts";
import type { KinOutsideMediaLoad } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { PersonIdentity } from "./KinIdentity.ts";

/**
 * Keeps a page's decision (`decideComposedPage`) when it is first stored. A decision stands, as
 * a message's do: a page kept again by a later write, such as a doc's unchanged block, keeps it.
 */
export const keepVisualPageLoad = Effect.fn("KinVisualOutside.keep")(function* (
  orgId: KinOrgId,
  attachmentId: string,
  load: KinOutsideMediaLoad,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO kin_visual_outside (org_id, attachment_id, load)
    VALUES (${orgId}, ${attachmentId.toLowerCase()}, ${load})
    ON CONFLICT (org_id, attachment_id) DO NOTHING`;
});

/**
 * Whether a page is served with nothing from outside until a tap: its decision waits and nobody
 * who sees it has tapped. A page with no stored decision (made before they were kept) waits, as a
 * message whose turn is unknown does.
 */
export const visualPageWaits = Effect.fn("KinVisualOutside.waits")(function* (
  orgId: KinOrgId,
  attachmentId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ load: KinOutsideMediaLoad; tappedAt: number | null }>`SELECT load,
      tapped_at AS "tappedAt"
    FROM kin_visual_outside WHERE org_id = ${orgId} AND attachment_id = ${attachmentId.toLowerCase()}`;
  return row === undefined || (row.load === "tap" && row.tappedAt === null);
});

const notFound = new KinChatError({ reason: "not_found", message: "Visual not found." });

/**
 * Someone who may see the page lets it load from outside, for this page as it is now: a changed
 * page is a new file with its own decision, so a tap never carries over to it.
 */
export const tapVisualPage = Effect.fn("KinVisualOutside.tap")(function* <E>(
  people: ReadonlyArray<PersonIdentity>,
  input: KinVisualOutsideInput,
  readable: (attachmentId: string) => Effect.Effect<boolean, E>,
) {
  const person = people.find((candidate) => candidate.orgId === input.orgId);
  const attachmentId = input.attachmentId.toLowerCase();
  // A refusal reads as a missing page, so an id tells nothing.
  if (person === undefined || !(yield* readable(attachmentId))) return yield* notFound;
  const sql = yield* SqlClient.SqlClient;
  const at = (yield* DateTime.now).epochMilliseconds;
  yield* sql`INSERT INTO kin_visual_outside (org_id, attachment_id, load, tapped_by, tapped_at)
    VALUES (${input.orgId}, ${attachmentId}, 'tap', ${person.personId}, ${at})
    ON CONFLICT (org_id, attachment_id) DO UPDATE SET tapped_by = excluded.tapped_by,
      tapped_at = excluded.tapped_at
    WHERE kin_visual_outside.load = 'tap' AND kin_visual_outside.tapped_at IS NULL`;
  return { attachmentId, waits: yield* visualPageWaits(input.orgId, attachmentId) };
});
