import type { EnvironmentId, KinDocFile, KinOrgId, KinRecordKey } from "@t3tools/contracts";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { AtomRegistry } from "effect/reactivity";
import { useSyncExternalStore } from "react";

import { AttachmentFilePreview } from "../components/files/AttachmentFilePreview";
import { Dialog, DialogPopup, DialogTitle } from "../components/ui/dialog";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { kinClient } from "./kinClient";

/** A file the host keeps as an attachment: a chat upload, or the PDF a doc was made into. */
export interface KinPreviewFile {
  readonly environmentId: EnvironmentId;
  readonly attachmentId: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
}

let shown: KinPreviewFile | null = null;
const listeners = new Set<() => void>();
const show = (file: KinPreviewFile | null) => {
  shown = file;
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Opens the file over the page, in T3's previewer: the page underneath stays where it was. */
export const openKinFilePreview = (file: KinPreviewFile) => show(file);

export const kinDocPreviewFile = (environmentId: EnvironmentId, file: KinDocFile) => ({
  environmentId,
  attachmentId: file.attachmentId,
  name: file.name,
  mimeType: file.mimeType,
  sizeBytes: file.bytes,
});

/**
 * A doc's made file, read on the reader's own session, or null when the doc is words (or can't be
 * read now). The host's doc read decides who may see it, as the Docs page's does.
 */
function readKinDocFile(
  target: { readonly environmentId: EnvironmentId; readonly orgId: KinOrgId | string },
  key: KinRecordKey,
): Promise<KinDocFile | null> {
  const atom = kinClient.doc({
    environmentId: target.environmentId,
    input: { orgId: target.orgId as KinOrgId, key },
  });
  return Effect.runPromise(
    AtomRegistry.getResult(appAtomRegistry, atom, { suspendOnWaiting: true }).pipe(
      Effect.map((doc) => doc.version.file ?? null),
      Effect.timeout("10 seconds"),
      Effect.orElseSucceed(() => null),
    ),
  );
}

/** A doc's made file from a read already on screen; null while it loads or for words. */
export const kinDocFileOf = (
  result: AsyncResult.AsyncResult<
    { readonly version: { readonly file?: KinDocFile | undefined } },
    unknown
  >,
) => Option.getOrNull(AsyncResult.value(result))?.version.file ?? null;

/**
 * Opens a doc in place when it is a made file (an invoice's PDF); otherwise `elsewhere` opens it
 * where it lives.
 */
export async function openKinDoc(
  target: { readonly environmentId: EnvironmentId; readonly orgId: KinOrgId | string },
  key: KinRecordKey,
  elsewhere: () => void,
) {
  const file = await readKinDocFile(target, key);
  if (file === null) elsewhere();
  else openKinFilePreview(kinDocPreviewFile(target.environmentId, file));
}

/** The one previewer for Kin's pages; Escape, its Close and a click outside put it away. */
export function KinFilePreviewHost() {
  const file = useSyncExternalStore(subscribe, () => shown);
  if (file === null) return null;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) show(null);
      }}
    >
      <DialogPopup
        className="h-[min(85vh,52rem)] max-w-4xl overflow-hidden"
        showCloseButton={false}
      >
        <DialogTitle className="sr-only">{file.name}</DialogTitle>
        <AttachmentFilePreview
          key={file.attachmentId}
          name={file.name}
          mimeType={file.mimeType}
          sizeBytes={file.sizeBytes}
          asset={{ environmentId: file.environmentId, attachmentId: file.attachmentId }}
          onClose={() => show(null)}
        />
      </DialogPopup>
    </Dialog>
  );
}
