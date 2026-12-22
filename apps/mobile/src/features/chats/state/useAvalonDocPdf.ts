import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_INVOICE_PDF_READS,
  avalonInvoicePdf,
  type AvalonInvoiceView,
} from "@t3tools/client-runtime/avalon/avalonInvoices";
import type { EnvironmentId, AvalonOrgId, AvalonRecordKey } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { useState } from "react";

import type { FilePreviewSource } from "../../../components/ui/FilePreviewModal";
import { appAtomRegistry } from "../../../state/atom-registry";
import { avalonDocFilePreview } from "../avalonDocFileLook";
import { avalonClient } from "./avalonClient";
import { useAvalonWorkLink } from "./avalonWorkLink";
import type { AvalonWorkTarget } from "./useAvalonWork";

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
  { environmentId, orgId }: AvalonWorkTarget,
  invoice: Pick<AvalonInvoiceView, "documents"> | null,
) {
  const docs = (invoice?.documents ?? []).slice(0, AVALON_INVOICE_PDF_READS).map((doc) => doc.key);
  return useAtomValue(pdfAtom(JSON.stringify({ environmentId, orgId, docs } satisfies PdfKey)));
}

// The doc read is shared with the page's other reads, so a doc already read opens at once.
const readDocFile = async (target: AvalonWorkTarget, key: AvalonRecordKey) => {
  const exit = await Effect.runPromiseExit(
    AtomRegistry.getResult(
      appAtomRegistry,
      avalonClient.doc({
        environmentId: target.environmentId,
        input: { orgId: target.orgId, key },
      }),
    ),
  );
  return Exit.isSuccess(exit) ? (exit.value.version.file ?? null) : null;
};

/**
 * Opens a doc's made file (an invoice or receipt PDF) straight in the viewer; a doc with no file,
 * or one that couldn't be read, opens on its own page instead.
 */
export function useAvalonDocFileOpen(target: AvalonWorkTarget) {
  const openRecord = useAvalonWorkLink();
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
  const [opening, setOpening] = useState<AvalonRecordKey | null>(null);
  const open = async (doc: AvalonRecordKey) => {
    if (opening !== null) return;
    setOpening(doc);
    const file = await readDocFile(target, doc);
    setOpening(null);
    if (file === null)
      openRecord("AvalonDoc", { environmentId: target.environmentId, orgId: target.orgId, doc });
    else setPreview(avalonDocFilePreview(target.environmentId, file));
  };
  return { open, opening, preview, close: () => setPreview(null) };
}
