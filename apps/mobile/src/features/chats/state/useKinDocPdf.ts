import { useAtomValue } from "@effect/atom-react";
import {
  KIN_INVOICE_PDF_READS,
  kinInvoicePdf,
  type KinInvoiceView,
} from "@t3tools/client-runtime/kin/kinInvoices";
import type { EnvironmentId, KinOrgId, KinRecordKey } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { useState } from "react";

import type { FilePreviewSource } from "../../../components/ui/FilePreviewModal";
import { appAtomRegistry } from "../../../state/atom-registry";
import { kinDocFilePreview } from "../kinDocFileLook";
import { kinClient } from "./kinClient";
import { useKinWorkLink } from "./kinWorkLink";
import type { KinWorkTarget } from "./useKinWork";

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
  { environmentId, orgId }: KinWorkTarget,
  invoice: Pick<KinInvoiceView, "documents"> | null,
) {
  const docs = (invoice?.documents ?? []).slice(0, KIN_INVOICE_PDF_READS).map((doc) => doc.key);
  return useAtomValue(pdfAtom(JSON.stringify({ environmentId, orgId, docs } satisfies PdfKey)));
}

// The doc read is shared with the page's other reads, so a doc already read opens at once.
const readDocFile = async (target: KinWorkTarget, key: KinRecordKey) => {
  const exit = await Effect.runPromiseExit(
    AtomRegistry.getResult(
      appAtomRegistry,
      kinClient.doc({ environmentId: target.environmentId, input: { orgId: target.orgId, key } }),
    ),
  );
  return Exit.isSuccess(exit) ? (exit.value.version.file ?? null) : null;
};

/**
 * Opens a doc's made file (an invoice or receipt PDF) straight in the viewer; a doc with no file,
 * or one that couldn't be read, opens on its own page instead.
 */
export function useKinDocFileOpen(target: KinWorkTarget) {
  const openRecord = useKinWorkLink();
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
  const [opening, setOpening] = useState<KinRecordKey | null>(null);
  const open = async (doc: KinRecordKey) => {
    if (opening !== null) return;
    setOpening(doc);
    const file = await readDocFile(target, doc);
    setOpening(null);
    if (file === null)
      openRecord("KinDoc", { environmentId: target.environmentId, orgId: target.orgId, doc });
    else setPreview(kinDocFilePreview(target.environmentId, file));
  };
  return { open, opening, preview, close: () => setPreview(null) };
}
