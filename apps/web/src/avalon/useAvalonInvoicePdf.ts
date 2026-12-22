import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_INVOICE_PDF_READS,
  avalonInvoicePdf,
  type AvalonInvoiceView,
} from "@t3tools/client-runtime/avalon/avalonInvoices";
import type { EnvironmentId, AvalonOrgId, AvalonRecordKey } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { avalonClient } from "./avalonClient";

interface PdfKey {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly docs: ReadonlyArray<AvalonRecordKey>;
}

// Keyed by text so an equal set of docs is one atom across renders.
const pdfAtom = Atom.family((key: string) => {
  const { environmentId, orgId, docs } = JSON.parse(key) as PdfKey;
  return Atom.make((get) =>
    avalonInvoicePdf(
      docs.map((doc) => {
        const read = get(avalonClient.doc({ environmentId, input: { orgId, key: doc } }));
        return {
          key: doc,
          doc: AsyncResult.isSuccess(read)
            ? read.value
            : AsyncResult.isFailure(read)
              ? ("failed" as const)
              : ("reading" as const),
        };
      }),
    ),
  );
});

/** The PDF an invoice's mail would carry, read through the reader's own doc reads. */
export function useAvalonInvoicePdf(
  environmentId: EnvironmentId,
  orgId: AvalonOrgId | string,
  invoice: Pick<AvalonInvoiceView, "documents"> | null,
) {
  const docs = (invoice?.documents ?? []).slice(0, AVALON_INVOICE_PDF_READS).map((doc) => doc.key);
  return useAtomValue(
    pdfAtom(JSON.stringify({ environmentId, orgId: orgId as AvalonOrgId, docs } satisfies PdfKey)),
  );
}
