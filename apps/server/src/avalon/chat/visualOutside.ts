import { AvalonChatError, type AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonOutsideMediaLoad } from "@t3tools/contracts/avalonOutsideMedia";
import type { AvalonVisualOutsideInput } from "@t3tools/contracts/avalonVisual";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { PersonIdentity } from "./AvalonIdentity.ts";

/**
 * Keeps a page's decision (`decideComposedPage`) when it is first stored. A decision stands, as
 * a message's do: a page kept again by a later write, such as a doc's unchanged block, keeps it.
 */
export const keepVisualPageLoad = Effect.fn("AvalonVisualOutside.keep")(function* (
  orgId: AvalonOrgId,
  attachmentId: string,
  load: AvalonOutsideMediaLoad,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_visual_outside (org_id, attachment_id, load)
    VALUES (${orgId}, ${attachmentId.toLowerCase()}, ${load})
    ON CONFLICT (org_id, attachment_id) DO NOTHING`;
});

/** A page's kept decision; none for a page made before decisions were kept. */
export const visualPageLoad = Effect.fn("AvalonVisualOutside.load")(function* (
  orgId: AvalonOrgId,
  attachmentId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ load: AvalonOutsideMediaLoad }>`SELECT load
    FROM avalon_visual_outside WHERE org_id = ${orgId} AND attachment_id = ${attachmentId.toLowerCase()}`;
  return row?.load;
});

/**
 * Whether a page waits for a viewer's tap before it loads anything from outside. A page with no
 * kept decision doesn't: it is shown as it always was, on the company's allowed hosts only.
 * A tap is never stored: each viewer's own signed token opens it for them (`visualTap.ts`).
 */
export const visualPageWaits = (orgId: AvalonOrgId, attachmentId: string) =>
  Effect.map(visualPageLoad(orgId, attachmentId), (load) => load === "tap");

const notFound = new AvalonChatError({ reason: "not_found", message: "Visual not found." });

/**
 * One viewer taps a page that waits: they get a signed token for their own session, which the
 * serving route checks on each load. Nothing changes for anyone else.
 */
export const tapVisualPage = Effect.fn("AvalonVisualOutside.tap")(function* <E>(
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonVisualOutsideInput,
  readable: (attachmentId: string) => Effect.Effect<boolean, E>,
  mint: (attachmentId: string) => Effect.Effect<string, E>,
) {
  const person = people.find((candidate) => candidate.orgId === input.orgId);
  const attachmentId = input.attachmentId.toLowerCase();
  // A refusal reads as a missing page, so an id tells nothing.
  if (person === undefined || !(yield* readable(attachmentId))) return yield* notFound;
  const waits = yield* visualPageWaits(input.orgId, attachmentId);
  return waits ? { attachmentId, waits, tap: yield* mint(attachmentId) } : { attachmentId, waits };
});
