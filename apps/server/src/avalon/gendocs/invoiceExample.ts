import { AvalonChatError, type AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { billingClientId } from "../work/billTo.ts";
import { companyMoney } from "../work/companyProfile.ts";
import { AvalonRecords } from "../work/AvalonRecords.ts";
import { isUnissuedDraft, listDef } from "../work/registers.ts";
import { issuedNumber } from "./numbering.ts";

const readGiven = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);
const noRecipe =
  "This invoice has no saved recipe. Use its PDF as a reference for the layout and provide the new lines.";
const refused = (message: string) =>
  new AvalonChatError({ reason: "invalid_state", message: `${message} Nothing was made.` });

export const invoiceExample = Effect.fn("AvalonInvoiceExample.read")(function* (
  orgId: AvalonOrgId,
  sourceKey: string,
  draftKey: string | undefined,
) {
  if (draftKey === undefined || draftKey === sourceKey)
    return yield* refused("Name a different draft invoice in entry to use this example.");
  const records = yield* AvalonRecords;
  const source = yield* records.get(orgId, sourceKey);
  const draft = yield* records.get(orgId, draftKey);
  if (draft === undefined || !(yield* isUnissuedDraft(orgId, draft)))
    return yield* refused("The new invoice must still be a draft.");
  if (source === undefined || source.registerId !== "invoices" || source.state === "dropped")
    return yield* refused("The example must be an earlier issued invoice.");
  const customer = billingClientId(source);
  if (customer === null || customer !== billingClientId(draft))
    return yield* refused(
      "Use an example invoice for the same saved client to copy its lines and terms.",
    );
  const number = yield* issuedNumber(orgId, source.recordId);
  if (number === undefined) return yield* refused(noRecipe);
  const currency =
    draft.currency ??
    (yield* listDef(orgId, "invoices"))?.currency ??
    (yield* companyMoney(orgId)).homeCurrency;
  if (source.currency !== currency)
    return yield* refused(
      "The example and draft use different currencies; provide the new lines instead.",
    );

  const sql = yield* SqlClient.SqlClient;
  const [used] = yield* sql<{ recipe: string; commit: string; given: string }>`SELECT
      recipe, recipe_commit AS "commit", given_json AS given FROM avalon_doc_jobs
    WHERE org_id = ${orgId} AND entry_record_id = ${source.recordId} AND number = ${number}
      AND outcome_json IS NOT NULL AND given_json IS NOT NULL AND recipe IS NOT NULL
    ORDER BY created_at DESC, worker_id DESC LIMIT 1`;
  if (used === undefined) return yield* refused(noRecipe);
  const decoded = readGiven(used.given);
  if (decoded._tag === "None")
    return yield* refused("Avalon Flow couldn't read this invoice's saved inputs.");
  // The draft keeps its own recipient, invoice number, dates and payments. Only line items and
  // explicit terms/text are copied; amounts derived from those lines are recalculated.
  const given = Object.fromEntries(
    ["lines", "notes", "terms", "paymentTerms"].flatMap((field) =>
      Object.hasOwn(decoded.value, field) ? [[field, decoded.value[field]]] : [],
    ),
  );
  return { recipe: used.recipe, commit: used.commit, given };
});
