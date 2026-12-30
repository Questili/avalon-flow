import { AVALON_IMPORT_FILE } from "@t3tools/client-runtime/avalon/engine/importFile";
import { avalonFailure } from "@t3tools/client-runtime/avalon/avalonAnswers";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonDocFile } from "@t3tools/contracts/avalonDocs";
import type { AvalonRecordKey } from "@t3tools/contracts/avalonWork";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { getMessages, useGT, useMessages } from "gt-react";
import { UploadIcon } from "lucide-react";
import { createContext, use, useSyncExternalStore } from "react";

import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Spinner } from "../components/ui/spinner";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { avalonImportFromChat } from "./engine/importFile";
import { avalonClient } from "./avalonClient";
import { LazyAttachmentFilePreview } from "./AvalonLazyFilePreview";

/** A file the host keeps as an attachment: a chat upload, or the PDF a doc was made into. */
export interface AvalonPreviewFile {
  readonly environmentId: EnvironmentId;
  /** The company whose chat it is in, so its rows can go to a Space there. */
  readonly orgId?: AvalonOrgId | string;
  readonly attachmentId: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
}

type Shown =
  | { readonly _tag: "file"; readonly file: AvalonPreviewFile }
  | { readonly _tag: "opening" }
  | {
      readonly _tag: "failed";
      readonly text: string;
      readonly retry: (() => void) | null;
    };

let shown: Shown | null = null;
// Each open or close takes the next number; a doc read that comes back under an older one is dropped.
let request = 0;
const listeners = new Set<() => void>();
const show = (next: Shown | null) => {
  shown = next;
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const close = () => {
  request += 1;
  show(null);
};

/** Opens the file over the page, in T3's previewer: the page underneath stays where it was. */
export const openAvalonFilePreview = (file: AvalonPreviewFile) => {
  request += 1;
  show({ _tag: "file", file });
};

export const avalonDocPreviewFile = (environmentId: EnvironmentId, file: AvalonDocFile) => ({
  environmentId,
  attachmentId: file.attachmentId,
  name: file.name,
  mimeType: file.mimeType,
  sizeBytes: file.bytes,
});

type DocRead =
  | { readonly _tag: "file"; readonly file: AvalonDocFile }
  | { readonly _tag: "words" }
  | {
      readonly _tag: "failed";
      readonly text: string;
      readonly retry: boolean;
    };

const docAtom = (
  target: { readonly environmentId: EnvironmentId; readonly orgId: AvalonOrgId | string },
  key: AvalonRecordKey,
) =>
  avalonClient.doc({
    environmentId: target.environmentId,
    input: { orgId: target.orgId as AvalonOrgId, key },
  });

/** A doc read on the reader's own session: the host's doc read decides who may see it. */
async function readAvalonDoc(
  target: { readonly environmentId: EnvironmentId; readonly orgId: AvalonOrgId | string },
  key: AvalonRecordKey,
): Promise<DocRead> {
  const atom = docAtom(target, key);
  const exit = await Effect.runPromiseExit(
    AtomRegistry.getResult(appAtomRegistry, atom, { suspendOnWaiting: true }).pipe(
      Effect.timeout("10 seconds"),
    ),
  );
  if (Exit.isSuccess(exit))
    return exit.value.version.file === undefined
      ? { _tag: "words" }
      : { _tag: "file", file: exit.value.version.file };
  // The dialog's title says what didn't happen; this says why.
  const failure = avalonFailure(exit.cause, "", undefined, await getMessages());
  return { _tag: "failed", text: failure.text.trim(), retry: failure.retry };
}

// A quick read opens straight away; a slow one says it is opening.
const OPENING_AFTER_MS = 300;

/**
 * Opens a doc in place when it is a made file (an invoice's PDF); otherwise `elsewhere` opens it
 * where it lives. A newer open, a close or a move to another page meanwhile drops this one.
 */
export async function openAvalonDoc(
  target: { readonly environmentId: EnvironmentId; readonly orgId: AvalonOrgId | string },
  key: AvalonRecordKey,
  elsewhere: () => void,
  /** Where a made file opens; over the page by default. */
  onFile: (file: AvalonPreviewFile) => void = openAvalonFilePreview,
) {
  request += 1;
  const mine = request;
  const from = window.location.href;
  const cancelSlow = scheduleAvalonBounded({ delayMs: OPENING_AFTER_MS, maxRuns: 1 }, () => {
    if (request === mine) show({ _tag: "opening" });
  });
  const read = await readAvalonDoc(target, key);
  cancelSlow();
  if (request !== mine || window.location.href !== from) return;
  if (read._tag === "file") {
    if (shown?._tag === "opening") show(null);
    onFile(avalonDocPreviewFile(target.environmentId, read.file));
  } else if (read._tag === "words") {
    show(null);
    elsewhere();
  } else
    show({
      _tag: "failed",
      text: read.text,
      retry: read.retry
        ? () => {
            // The failed read is kept; Try again asks the host afresh.
            appAtomRegistry.refresh(docAtom(target, key));
            void openAvalonDoc(target, key, elsewhere, onFile);
          }
        : null,
    });
}

/** How what's inside opens a made file, and a doc of words; null keeps the doc's own place. */
export interface AvalonOpenHere {
  readonly file: (file: AvalonPreviewFile) => void;
  readonly doc: ((key: AvalonRecordKey) => void) | null;
}
const AvalonOpenHereContext = createContext<AvalonOpenHere>({
  file: openAvalonFilePreview,
  doc: null,
});

/** The panel beside a chat opens both as its own tabs. */
export const AvalonOpenHereProvider = AvalonOpenHereContext.Provider;
export const useAvalonOpenHere = () => use(AvalonOpenHereContext);

/** The one previewer for Avalon's pages; Escape, its Close and a click outside put it away. */
export function AvalonFilePreviewHost() {
  const now = useSyncExternalStore(subscribe, () => shown);
  const gt = useGT();
  const m = useMessages();
  if (now === null) return null;
  const importRows = now._tag === "file" ? avalonImportFromChat(now.file) : undefined;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      {now._tag === "file" ? (
        <DialogPopup
          className="h-[min(85vh,52rem)] max-w-4xl overflow-hidden"
          showCloseButton={false}
        >
          <DialogTitle className="sr-only">{now.file.name}</DialogTitle>
          <LazyAttachmentFilePreview
            key={now.file.attachmentId}
            name={now.file.name}
            mimeType={now.file.mimeType}
            sizeBytes={now.file.sizeBytes}
            asset={{ environmentId: now.file.environmentId, attachmentId: now.file.attachmentId }}
            onClose={close}
          />
          {importRows === undefined ? null : (
            <div className="flex shrink-0 justify-end border-t border-border px-4 py-3">
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  close();
                  importRows();
                }}
              >
                <UploadIcon />
                {m(AVALON_IMPORT_FILE.action)}
              </Button>
            </div>
          )}
        </DialogPopup>
      ) : (
        <DialogPopup className="max-w-sm" showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>
              {now._tag === "opening" ? gt`Opening the file…` : gt`The file didn't open`}
            </DialogTitle>
            <DialogDescription role="status">
              {now._tag === "opening" ? <Spinner className="size-4" /> : now.text}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={close}>
              {gt`Close`}
            </Button>
            {now._tag === "failed" && now.retry !== null ? (
              // oxlint-disable-next-line t3code/avalon-failure-words -- AVALON_RETRY translated; shown only when avalonFailure says retry
              <Button onClick={now.retry}>{gt`Try again`}</Button>
            ) : null}
          </DialogFooter>
        </DialogPopup>
      )}
    </Dialog>
  );
}
