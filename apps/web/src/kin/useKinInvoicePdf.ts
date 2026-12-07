import { useAtomValue } from "@effect/atom-react";
import {
  KIN_INVOICE_PDF_READS,
  kinInvoicePdf,
  type KinInvoiceView,
} from "@t3tools/client-runtime/kin/kinInvoices";
import type { EnvironmentId, KinOrgId, KinRecordKey } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { kinClient } from "./kinClient";

interface PdfKey {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly docs: ReadonlyArray<KinRecordKey>;
}

// Keyed by text so an equal set of docs is one atom across renders.
const pdfAtom = Atom.family((key: string) => {
  const { environmentId, orgId, docs } = JSON.parse(key) as PdfKey;
  return Atom.make((get) =>
    kinInvoicePdf(
      docs.map((doc) => {
        const read = get(kinClient.doc({ environmentId, input: { orgId, key: doc } }));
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
export function useKinInvoicePdf(
  environmentId: EnvironmentId,
  orgId: KinOrgId | string,
  invoice: Pick<KinInvoiceView, "documents"> | null,
) {
  const docs = (invoice?.documents ?? []).slice(0, KIN_INVOICE_PDF_READS).map((doc) => doc.key);
  return useAtomValue(
    pdfAtom(JSON.stringify({ environmentId, orgId: orgId as KinOrgId, docs } satisfies PdfKey)),
  );
}
