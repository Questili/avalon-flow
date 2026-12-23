import {
  KIN_FILES,
  kinFilesRefusal,
  type KinFilesOutcome,
} from "@t3tools/client-runtime/kin/kinFiles";
import type { KinFileSendOpened } from "@t3tools/client-runtime/kin/kinFileSend";
import { runKinCommand } from "@t3tools/client-runtime/kin/kinRunCommand";
import { KIN_CHECK_CONNECTION } from "@t3tools/client-runtime/kin/kinAnswers";
import { createKinFileLinkReader } from "@t3tools/client-runtime/kin/kinFileLink";
import { makeKinFilesClient } from "@t3tools/client-runtime/kin/kinFilesClient";
import { makeKinFilesHooks } from "@t3tools/client-runtime/kin/react/kinFilesHooks";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  KinAttachment,
  KinChatId,
  KinFileId,
  KinOrgId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { getMessages } from "gt-react-native";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../../../connection/runtime";
import { nativeViewerErrorMessage, shareLocalAttachment } from "../../../lib/attachmentDownload";
import {
  prepareTurnAttachments,
  releasePendingAttachmentUploads,
} from "../../../lib/attachmentUpload";
import {
  removePersistedComposerAttachmentFile,
  type DraftComposerAttachment,
} from "../../../lib/composerImages";
import { MobileSecureStorage } from "../../../persistence/mobile-secure-storage";
import { appAtomRegistry } from "../../../state/atom-registry";
import { environmentSession } from "../../../state/session";
import { uploadComposerAttachmentShared } from "../../../state/composer-attachment-uploads";
import { kinFilesDownload } from "./kinFilesLocal";
import { kinHookApp } from "./kinHookApp";
import { kinDeviceAttachmentSteps } from "./kinDeviceAttachmentSteps";
import { kinLocalAttachment } from "./kinLocalAttachment";
import { kinSendPicked } from "./kinSendPicked";

export { kinFilesPick } from "./kinFilesLocal";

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
export const kinFiles = makeKinFilesClient(connectionAtomRuntime);

export const {
  useKinFilesChanges,
  useKinFilesSearch,
  useKinFileItem,
  useKinFileLines,
  useKinFilesDisplay,
} = makeKinFilesHooks(kinHookApp, kinFiles, {
  saved: Atom.make((get) => AsyncResult.getOrElse(get(savedDisplay), () => null)),
  save: (value) => appAtomRegistry.set(saveDisplay, value),
});

/** A file's address on this phone's connection, with a media ticket where a token signs in. */
const kinFileLink = createKinFileLinkReader({
  runtime: connectionAtomRuntime,
  registry: appAtomRegistry,
  preparedConnectionAtom: environmentSession.preparedConnectionValueAtom,
});

/**
 * The last change made from a Files sheet, so the list under it shows its Undo once the sheet
 * closes. `at` tells two equal sentences apart.
 */
export const kinFilesDoneAtom = Atom.make<{
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly text: string;
  readonly batchId: string | null;
  readonly at: number;
} | null>(null).pipe(Atom.keepAlive);

/** Holds a change's text and Undo for the list; null when it was a refusal, which it returns. */
export function kinFilesReportDone(
  target: { readonly environmentId: EnvironmentId; readonly orgId: KinOrgId },
  outcome: KinFilesOutcome,
): string | null {
  if (outcome._tag !== "done") return outcome.text;
  appAtomRegistry.set(kinFilesDoneAtom, {
    ...target,
    text: outcome.text,
    batchId: outcome.batchId,
    at: Date.now(),
  });
  return null;
}

/**
 * Picked files through the composer's upload path, as the references the host claims into a
 * folder; or why not. The phone's own copies go once they are sent or refused.
 */
export async function kinFilesUploadDrafts(
  environmentId: EnvironmentId,
  drafts: ReadonlyArray<DraftComposerAttachment>,
): Promise<
  | { readonly _tag: "ready"; readonly attachments: ReadonlyArray<KinAttachment> }
  | { readonly _tag: "failed"; readonly text: string }
> {
  // One at a time, so on a failure every earlier upload has settled and can be let go.
  const held: Array<string> = [];
  const prepared = await settlePromise(() =>
    kinSendPicked(environmentId, drafts, () =>
      Effect.runPromise(
        prepareTurnAttachments({
          environmentId,
          attachments: drafts,
          supportsImageUploads: true,
          uploadAttachment: (attachment) =>
            uploadComposerAttachmentShared(environmentId, attachment).pipe(
              Effect.tap((id) => Effect.sync(() => held.push(id))),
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
    await kinFilesReleaseIds(environmentId, held);
    return { _tag: "failed", text } as const;
  };
  const m = await getMessages();
  if (AsyncResult.isFailure(prepared))
    return failed(`${m(KIN_FILES.uploadDropped)} ${m(KIN_CHECK_CONNECTION)}`);
  if (prepared.value.status !== "ready") return failed(m(KIN_FILES.uploadFailed));
  const attachments = prepared.value.attachments.flatMap((uploaded): Array<KinAttachment> => {
    if ("dataUrl" in uploaded) return [];
    const { id, name, mimeType, sizeBytes } = uploaded;
    return [{ type: uploaded.type, id, name, mimeType, sizeBytes }];
  });
  return attachments.length === drafts.length
    ? { _tag: "ready", attachments }
    : failed(m(KIN_FILES.uploadFailed));
}

async function kinFilesReleaseIds(environmentId: EnvironmentId, ids: ReadonlyArray<string>) {
  if (ids.length === 0) return;
  await releasePendingAttachmentUploads(environmentId, ids).catch((cause: unknown) =>
    console.warn("[kin-files] could not let go of uploads", cause),
  );
}

/** Uploads the host refused to claim, let go so they don't wait on the host. */
export const kinFilesReleaseUploads = (
  environmentId: EnvironmentId,
  attachments: ReadonlyArray<KinAttachment>,
) =>
  kinFilesReleaseIds(
    environmentId,
    attachments.map((one) => one.id),
  );

/** A file's bytes in this phone's cache, fetched through its ticketed address; null when not. */
export async function kinFilesFetchLocal(
  environmentId: EnvironmentId,
  path: string,
  signal: AbortSignal,
): Promise<{ readonly uri: string; readonly dispose: () => void } | null> {
  const url = await kinFileLink(environmentId, path);
  return url === null || signal.aborted ? null : kinFilesDownload(url, signal);
}

/** A file's bytes handed to the share sheet; null when done, else what to say. */
export async function kinFilesShare(input: {
  readonly environmentId: EnvironmentId;
  readonly path: string;
  readonly file: { readonly name: string; readonly mimeType: string };
  readonly signal: AbortSignal;
}): Promise<string | null> {
  const local = await kinFilesFetchLocal(input.environmentId, input.path, input.signal);
  if (input.signal.aborted) return null;
  const m = await getMessages();
  if (local === null) return m(KIN_FILES.openFailed);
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
export async function kinFilesChatOpen(input: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly id: KinFileId;
}) {
  const failed = (await getMessages())(KIN_FILES.openFailed);
  const answer = await runKinCommand(appAtomRegistry, kinFiles.get, {
    environmentId: input.environmentId,
    input: { orgId: input.orgId, id: input.id },
  });
  if (answer._tag !== "Success")
    return {
      _tag: "refused" as const,
      message: kinFilesRefusal(squashAtomCommandFailure(answer), failed),
    };
  const open = answer.value.open;
  if (open === undefined) return { _tag: "refused" as const, message: failed };
  return { _tag: "open" as const, ...open };
}

/** How many people in a chat can't open a file (`kin.files.reach`); null when the host can't say. */
export async function kinFilesCannotOpen(input: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly chatId: KinChatId;
  readonly id: KinFileId;
}) {
  const answer = await runKinCommand(appAtomRegistry, kinFiles.reach, {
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
export async function kinFilesChatFetch(input: {
  readonly environmentId: EnvironmentId;
  readonly opened: KinFileSendOpened & { readonly url: string };
  readonly maxBytes: number;
  readonly signal: AbortSignal;
}) {
  const m = await getMessages();
  const failed = m(KIN_FILES.openFailed);
  const { opened } = input;
  const local = await kinFilesFetchLocal(input.environmentId, opened.url, input.signal);
  if (local === null) return { _tag: "refused" as const, message: failed };
  try {
    const body = await kinLocalAttachment(
      {
        file: { uri: local.uri, name: opened.name, mimeType: opened.mimeType, sizeBytes: null },
        maxBytes: input.maxBytes,
        failed,
        resolve: m,
      },
      kinDeviceAttachmentSteps,
    );
    return { _tag: "read" as const, body };
  } catch (cause) {
    return { _tag: "refused" as const, message: cause instanceof Error ? cause.message : failed };
  } finally {
    local.dispose();
  }
}
