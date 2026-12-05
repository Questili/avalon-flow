import {
  KIN_FILES,
  KIN_FILES_MAX_BYTES,
  type KinFilesOutcome,
} from "@t3tools/client-runtime/kin/kinFiles";
import { KIN_CHECK_CONNECTION } from "@t3tools/client-runtime/kin/kinAnswers";
import { createKinFileLinkReader } from "@t3tools/client-runtime/kin/kinFileLink";
import { makeKinFilesClient } from "@t3tools/client-runtime/kin/kinFilesClient";
import { makeKinFilesHooks } from "@t3tools/client-runtime/kin/react/kinFilesHooks";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, KinAttachment, KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../../../connection/runtime";
import { m } from "../../../i18n/messages";
import { nativeViewerErrorMessage, shareLocalAttachment } from "../../../lib/attachmentDownload";
import {
  prepareTurnAttachments,
  releasePendingAttachmentUploads,
} from "../../../lib/attachmentUpload";
import {
  pickComposerFiles,
  pickComposerMedia,
  removePersistedComposerAttachmentFile,
  type DraftComposerAttachment,
} from "../../../lib/composerImages";
import { uuidv4 } from "../../../lib/uuid";
import { appAtomRegistry } from "../../../state/atom-registry";
import { environmentSession } from "../../../state/session";
import { uploadComposerAttachmentShared } from "../../../state/composer-attachment-uploads";
import { kinHookApp } from "./kinHookApp";

/** Files' reads and changes on this phone's connection. */
export const kinFiles = makeKinFilesClient(connectionAtomRuntime);

export const { useKinFilesOn, useKinFilesChanges, useKinFilesSearch } = makeKinFilesHooks(
  kinHookApp,
  kinFiles,
);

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

/** The document picker or the photo library, as chat attachments use them, up to Files' limit. */
export async function kinFilesPick(from: "file" | "photo") {
  if (from === "file") {
    const picked = await pickComposerFiles({ existingCount: 0, maxBytes: KIN_FILES_MAX_BYTES });
    return { drafts: picked.files, error: picked.error };
  }
  const picked = await pickComposerMedia({ existingCount: 0, maxVideoBytes: KIN_FILES_MAX_BYTES });
  return { drafts: picked.attachments, error: picked.error };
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
  if (AsyncResult.isFailure(prepared))
    return failed(`${m(KIN_FILES.uploadDropped)} ${KIN_CHECK_CONNECTION}`);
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
): Promise<{ readonly uri: string; readonly dispose: () => void } | null> {
  const url = await kinFileLink(environmentId, path);
  if (url === null) return null;
  const { Directory, File, Paths } = await import("expo-file-system");
  const directory = new Directory(Paths.cache, "kin-files", uuidv4());
  const dispose = () => {
    if (directory.exists) directory.delete();
  };
  try {
    directory.create({ idempotent: true, intermediates: true });
    const local = await File.downloadFileAsync(url, new File(directory, "file"));
    return { uri: local.uri, dispose };
  } catch {
    dispose();
    return null;
  }
}

/** A file's bytes handed to the share sheet; null when done, else what to say. */
export async function kinFilesShare(input: {
  readonly environmentId: EnvironmentId;
  readonly path: string;
  readonly file: { readonly name: string; readonly mimeType: string };
}): Promise<string | null> {
  const local = await kinFilesFetchLocal(input.environmentId, input.path);
  if (local === null) return m(KIN_FILES.openFailed);
  try {
    await shareLocalAttachment({
      uri: local.uri,
      attachment: { name: input.file.name, mimeType: input.file.mimeType },
      signal: new AbortController().signal,
    });
    return null;
  } catch (cause) {
    return nativeViewerErrorMessage(cause);
  } finally {
    local.dispose();
  }
}
