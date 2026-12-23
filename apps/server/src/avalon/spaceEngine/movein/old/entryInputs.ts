import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { AvalonOrgId } from "@t3tools/contracts";
import { AvalonRecords } from "./AvalonRecords.ts";
import { notFound } from "./recordRows.ts";

const decodeGiven = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

const draftJob = (recordId: string) => `typed-invoice:${recordId}`;

/** The latest filed document's inputs, or the typed invoice inputs before the first PDF. */
export const entryInputs = Effect.fn("AvalonDocMaker.entryInputs")(function* (
  orgId: AvalonOrgId,
  key: string,
  options?: { readonly includeTypedDraft: true },
) {
  const sql = yield* SqlClient.SqlClient;
  const entry = yield* (yield* AvalonRecords).get(orgId, key);
  if (entry === undefined) return yield* notFound(key);
  const draft = options?.includeTypedDraft === true ? draftJob(entry.recordId) : null;
  const [job] = yield* sql<{ givenJson: string }>`SELECT given_json AS "givenJson"
    FROM avalon_doc_jobs
    WHERE org_id = ${orgId} AND entry_record_id = ${entry.recordId} AND given_json IS NOT NULL
      AND ((recipe IS NOT NULL AND outcome_json IS NOT NULL) OR worker_id = ${draft})
    ORDER BY outcome_json IS NULL, created_at DESC, worker_id DESC LIMIT 1`;
  const decoded = job === undefined ? undefined : decodeGiven(job.givenJson);
  return decoded?._tag === "Some" ? decoded.value : {};
});
