import {
  AVALON_FILES,
  avalonFileClosed,
  avalonFilesRefusal,
  type AvalonFilesOutcome,
} from "@t3tools/client-runtime/avalon/avalonFiles";
import type { AvalonFileSendOpened } from "@t3tools/client-runtime/avalon/avalonFileSend";
import { runAvalonCommand } from "@t3tools/client-runtime/avalon/avalonRunCommand";
import { createAvalonFileLinkReader } from "@t3tools/client-runtime/avalon/avalonFileLink";
import { makeAvalonFilesClient } from "@t3tools/client-runtime/avalon/avalonFilesClient";
import { makeAvalonFilesHooks } from "@t3tools/client-runtime/avalon/react/avalonFilesHooks";
import { avalonSessionEnds } from "@t3tools/client-runtime/avalon/avalonSessionEnd";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  AvalonAttachment,
  AvalonChatId,
  AvalonFileId,
  AvalonOrgId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { getMessages, useMessages } from "gt-react-native";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../../../connection/runtime";
import { nativeViewerErrorMessage, shareLocalAttachment } from "../../../lib/attachmentDownload";
import {
  prepareTurnAttachments,
  releasePendingAttachmentUploads,
} from "../../../lib/attachmentUpload";
import { retainComposerAttachmentFileForPreview } from "../../../lib/composerAttachmentPreviewRetention";
import {
  isFileBackedComposerAttachment,
  removePersistedComposerAttachmentFile,
  type DraftComposerAttachment,
} from "../../../lib/composerImages";
import { MobileSecureStorage } from "../../../persistence/mobile-secure-storage";
import { appAtomRegistry } from "../../../state/atom-registry";
import { environmentSession } from "../../../state/session";
import { uploadComposerAttachmentShared } from "../../../state/composer-attachment-uploads";
import { useAvalonIsOwnerLevel } from "./avalonChatOnly";
import { avalonFilesDownload } from "./avalonFilesLocal";
import { avalonHookApp } from "./avalonHookApp";
import { avalonDeviceAttachmentSteps } from "./avalonDeviceAttachmentSteps";
import { avalonLocalAttachment } from "./avalonLocalAttachment";
import { avalonSendPicked } from "./avalonSendPicked";
import { avalonUploadProblem } from "./avalonUploadProblem";
import { avalonHostConnected } from "./useAvalonHost";

export { avalonFilesPick } from "./avalonFilesLocal";

/** What this person reads where a file, doc or folder won't open. */
export function useAvalonFileClosed(environmentId: EnvironmentId) {
  const m = useMessages();
  const ownerLevel = useAvalonIsOwnerLevel(environmentId);
  return (gone: Parameters<typeof avalonFileClosed>[0]) => avalonFileClosed(gone, ownerLevel, m);
}

const DISPLAY_KEY = "kin.filesDisplay";
const savedDisplay = connectionAtomRuntime.atom(
  MobileSecureStorage.pipe(
    Effect.flatMap((storage) => storage.getItem(DISPLAY_KEY)),
    Effect.orElseSucceed(() => null),
  ),
);
const saveDisplay = connectionAtomRuntime
  .fn((value: string) =>
    MobileSecureStorage.pipe(
      Effect.flatMap((storage) => storage.setItem(DISPLAY_KEY, value)),
      Effect.catch(() => Effect.logWarning("Saving the Files view failed")),
    ),
  )
  .pipe(Atom.keepAlive);

/** Files' reads and changes on this phone's connection. */
export const avalonFiles = makeAvalonFilesClient(connectionAtomRuntime);

export const {
  useAvalonFilesChanges,
  useAvalonFilesSearch,
  useAvalonFileItem,
  useAvalonFileLines,
  useAvalonFilesDisplay,
} = makeAvalonFilesHooks(avalonHookApp, avalonFiles, {
  saved: Atom.make((get) => AsyncResult.getOrElse(get(savedDisplay), () => null)),
  save: (value) => appAtomRegistry.set(saveDisplay, value),
});

/** A file's address on this phone's connection, with a media ticket where a token signs in. */
const avalonFileLink = createAvalonFileLinkReader({
  runtime: connectionAtomRuntime,
  registry: appAtomRegistry,
  preparedConnectionAtom: environmentSession.preparedConnectionValueAtom,
});

/**
 * The last change made from a Files sheet, so the list under it shows its Undo once the sheet
 * closes. `at` tells two equal sentences apart.
 */
export const avalonFilesDoneAtom = Atom.make<{
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly text: string;
  readonly batchId: string | null;
  readonly at: number;
} | null>(null).pipe(Atom.keepAlive);

/** The change whose Undo is on its way, so a folder opened meanwhile doesn't offer it again. */
export const avalonFilesUndoingAtom = Atom.make<object | null>(null).pipe(Atom.keepAlive);

// The next person on this phone never sees, or takes back, the last one's change.
avalonSessionEnds.onEnd(({ orgId: environmentId }) => {
  if (appAtomRegistry.get(avalonFilesDoneAtom)?.environmentId === environmentId)
    appAtomRegistry.set(avalonFilesDoneAtom, null);
});

/** Holds a change's text and Undo for the list; null when it was a refusal, which it returns. */
export function avalonFilesReportDone(
  target: { readonly environmentId: EnvironmentId; readonly orgId: AvalonOrgId },
  outcome: AvalonFilesOutcome,
): string | null {
  if (outcome._tag !== "done") return outcome.text;
  appAtomRegistry.set(avalonFilesDoneAtom, {
    ...target,
    text: outcome.text,
    batchId: outcome.batchId,
    at: Date.now(),
  });
  return null;
}

/** Keeps picked copies on the phone, whatever an upload does with them, until they are let go. */
export function avalonFilesHoldDrafts(drafts: ReadonlyArray<DraftComposerAttachment>): () => void {
  const files = drafts.filter(isFileBackedComposerAttachment);
  const releases = files.map((file) => retainComposerAttachmentFileForPreview(file));
  return () => {
    for (const release of releases) release();
    for (const file of files) void removePersistedComposerAttachmentFile(file.fileUri);
  };
}

/**
 * Picked files through the composer's upload path, as the references the host claims into a
 * folder; or why not. The phone's own copies go once they are sent or refused, unless something
 * still holds them (`avalonFilesHoldDrafts`).
 */
export async function avalonFilesUploadDrafts(
  environmentId: EnvironmentId,
  drafts: ReadonlyArray<DraftComposerAttachment>,
): Promise<
  | { readonly _tag: "ready"; readonly attachments: ReadonlyArray<AvalonAttachment> }
  | { readonly _tag: "failed"; readonly text: string }
> {
  // One at a time, so on a failure every earlier upload has settled and can be let go.
  const held: Array<string> = [];
  let stopped: string | null = null;
  const prepared = await settlePromise(() =>
    avalonSendPicked(environmentId, drafts, () =>
      Effect.runPromise(
        prepareTurnAttachments({
          environmentId,
          attachments: drafts,
          supportsImageUploads: true,
          uploadAttachment: (attachment) =>
            uploadComposerAttachmentShared(environmentId, attachment).pipe(
              Effect.tap((id) => Effect.sync(() => held.push(id))),
              Effect.tapError(() => Effect.sync(() => (stopped ??= attachment.name))),
            ),
        }),
      ),
    ),
  );
  await Promise.all(
    drafts.flatMap((draft) =>
      "fileUri" in draft && draft.fileUri !== undefined
        ? [removePersistedComposerAttachmentFile(draft.fileUri)]
        : [],
    ),
  );
  const failed = async (text: string) => {
    await avalonFilesReleaseIds(environmentId, held);
    return { _tag: "failed", text } as const;
  };
  const m = await getMessages();
  if (AsyncResult.isFailure(prepared))
    return failed(
      avalonUploadProblem(
        squashAtomCommandFailure(prepared),
        { connected: avalonHostConnected(environmentId), name: stopped },
        m,
      ),
    );
  if (prepared.value.status !== "ready") return failed(m(AVALON_FILES.uploadFailed));
  const attachments = prepared.value.attachments.flatMap((uploaded): Array<AvalonAttachment> => {
    if ("dataUrl" in uploaded) return [];
    const { id, name, mimeType, sizeBytes } = uploaded;
    return [{ type: uploaded.type, id, name, mimeType, sizeBytes }];
  });
  return attachments.length === drafts.length
    ? { _tag: "ready", attachments }
    : failed(m(AVALON_FILES.uploadFailed));
}

async function avalonFilesReleaseIds(environmentId: EnvironmentId, ids: ReadonlyArray<string>) {
  if (ids.length === 0) return;
  await releasePendingAttachmentUploads(environmentId, ids).catch((cause: unknown) =>
    console.warn("[avalon-files] could not let go of uploads", cause),
  );
}

/** Uploads the host refused to claim, let go so they don't wait on the host. */
export const avalonFilesReleaseUploads = (
  environmentId: EnvironmentId,
  attachments: ReadonlyArray<AvalonAttachment>,
) =>
  avalonFilesReleaseIds(
    environmentId,
    attachments.map((one) => one.id),
  );

/** A file's bytes in this phone's cache, fetched through its ticketed address; null when not. */
export async function avalonFilesFetchLocal(
  environmentId: EnvironmentId,
  path: string,
  signal: AbortSignal,
): Promise<{ readonly uri: string; readonly dispose: () => void } | null> {
  const url = await avalonFileLink(environmentId, path);
  return url === null || signal.aborted ? null : avalonFilesDownload(url, signal);
}

/** A file's bytes handed to the share sheet; null when done, else what to say. */
export async function avalonFilesShare(input: {
  readonly environmentId: EnvironmentId;
  readonly path: string;
  readonly file: { readonly name: string; readonly mimeType: string };
  readonly signal: AbortSignal;
}): Promise<string | null> {
  const local = await avalonFilesFetchLocal(input.environmentId, input.path, input.signal);
  if (input.signal.aborted) return null;
  const m = await getMessages();
  if (local === null) return m(AVALON_FILES.openFailed);
  try {
    await shareLocalAttachment({
      uri: local.uri,
      attachment: { name: input.file.name, mimeType: input.file.mimeType },
      signal: input.signal,
    });
    return null;
  } catch (cause) {
    return nativeViewerErrorMessage(cause, m);
  } finally {
    local.dispose();
  }
}

/** Send to chat: what the host says of a file now, its stored size included, before any bytes move. */
export async function avalonFilesChatOpen(input: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly id: AvalonFileId;
}) {
  const failed = (await getMessages())(AVALON_FILES.openFailed);
  const answer = await runAvalonCommand(appAtomRegistry, avalonFiles.get, {
    environmentId: input.environmentId,
    input: { orgId: input.orgId, id: input.id },
  });
  if (answer._tag !== "Success")
    return {
      _tag: "refused" as const,
      message: avalonFilesRefusal(squashAtomCommandFailure(answer), failed),
    };
  const open = answer.value.open;
  if (open === undefined) return { _tag: "refused" as const, message: failed };
  return { _tag: "open" as const, ...open };
}

/** How many people in a chat can't open a file (`avalon.files.reach`); null when the host can't say. */
export async function avalonFilesCannotOpen(input: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly chatId: AvalonChatId;
  readonly id: AvalonFileId;
}) {
  const answer = await runAvalonCommand(appAtomRegistry, avalonFiles.reach, {
    environmentId: input.environmentId,
    input: { orgId: input.orgId, chatId: input.chatId, ids: [input.id] },
  });
  if (answer._tag !== "Success") return null;
  return answer.value.files.find((one) => one.id === input.id)?.cannotOpen.length ?? null;
}

/**
 * Send to chat: an opened file's bytes, read with this phone's own session once they are known to
 * fit, as a copy a chat's box owns; what went wrong otherwise.
 */
export async function avalonFilesChatFetch(input: {
  readonly environmentId: EnvironmentId;
  readonly opened: AvalonFileSendOpened & { readonly url: string };
  readonly maxBytes: number;
  readonly signal: AbortSignal;
}) {
  const m = await getMessages();
  const failed = m(AVALON_FILES.openFailed);
  const { opened } = input;
  const local = await avalonFilesFetchLocal(input.environmentId, opened.url, input.signal);
  if (local === null) return { _tag: "refused" as const, message: failed };
  try {
    const body = await avalonLocalAttachment(
      {
        file: { uri: local.uri, name: opened.name, mimeType: opened.mimeType, sizeBytes: null },
        maxBytes: input.maxBytes,
        failed,
        resolve: m,
      },
      avalonDeviceAttachmentSteps,
    );
    return { _tag: "read" as const, body };
  } catch (cause) {
    return { _tag: "refused" as const, message: cause instanceof Error ? cause.message : failed };
  } finally {
    local.dispose();
  }
}
