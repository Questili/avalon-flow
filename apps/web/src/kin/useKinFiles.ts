import { makeKinFilesClient } from "@t3tools/client-runtime/kin/kinFilesClient";
import { makeKinFilesHooks } from "@t3tools/client-runtime/kin/react/kinFilesHooks";
import type { EnvironmentId, KinAttachment } from "@t3tools/contracts";

import type { ComposerFileAttachment } from "../composerDraftStore";
import { connectionAtomRuntime } from "../connection/runtime";
import {
  awaitAttachmentUploads,
  getUploadedAttachments,
  readAttachmentUpload,
  startAttachmentUpload,
} from "../lib/attachmentUploadQueue";
import { randomUUID } from "../lib/utils";
import { kinHookApp } from "./kinHookApp";

/** Files' reads and changes on this browser's connection. */
export const kinFiles = makeKinFilesClient(connectionAtomRuntime);

export const {
  useKinFilesRev,
  useKinFilesUnder,
  useKinFileItem,
  useKinFileLines,
  useKinFilesChanges,
  useKinFilesSearch,
} = makeKinFilesHooks(kinHookApp, kinFiles);

/**
 * One file's bytes through the composer's upload path; the host claims it into the folder.
 * `held` collects the local upload ids so the caller lets them go after the claim.
 */
export async function uploadKinFile(
  environmentId: EnvironmentId,
  file: File,
  held: Set<string>,
  failed: string,
): Promise<KinAttachment> {
  const draft: ComposerFileAttachment = {
    type: "file",
    id: randomUUID(),
    name: file.name,
    mimeType: (file.type === "" ? "application/octet-stream" : file.type).slice(0, 100),
    sizeBytes: file.size,
    file,
  };
  held.add(draft.id);
  startAttachmentUpload({ environmentId, image: draft });
  await awaitAttachmentUploads([draft.id]);
  const [uploaded] = getUploadedAttachments({ environmentId, images: [draft] }) ?? [];
  if (uploaded === undefined) {
    const upload = readAttachmentUpload(draft.id);
    throw new Error(upload?.status === "failed" ? upload.reason : failed);
  }
  return {
    type: "file",
    id: uploaded.id,
    name: draft.name,
    mimeType: uploaded.mimeType,
    sizeBytes: uploaded.sizeBytes,
  };
}
