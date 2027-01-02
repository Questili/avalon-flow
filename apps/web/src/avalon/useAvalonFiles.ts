import { makeAvalonFilesClient } from "@t3tools/client-runtime/avalon/avalonFilesClient";
import { makeAvalonFilesHooks } from "@t3tools/client-runtime/avalon/react/avalonFilesHooks";
import type { AvalonAttachment } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";

import type { ComposerFileAttachment } from "../composerDraftStore";
import { connectionAtomRuntime } from "../connection/runtime";
import {
  awaitAttachmentUploads,
  getUploadedAttachments,
  readAttachmentUpload,
  startAttachmentUpload,
} from "../lib/attachmentUploadQueue";
import { randomUUID } from "../lib/utils";
import { avalonHookApp } from "./avalonHookApp";

const DISPLAY_KEY = "t3code:avalon:files-display";

/** Files' reads and changes on this browser's connection. */
export const avalonFiles = makeAvalonFilesClient(connectionAtomRuntime);

export const {
  useAvalonFilesRev,
  useAvalonFilesUnder,
  useAvalonFileItem,
  useAvalonFileLines,
  useAvalonFolderReaders,
  useAvalonDocItem,
  useAvalonFilesChanges,
  useAvalonFilesSearch,
  useAvalonRecentFiles,
  useAvalonFilesDisplay,
} = makeAvalonFilesHooks(avalonHookApp, avalonFiles, {
  saved: Atom.make(() => {
    try {
      return window.localStorage.getItem(DISPLAY_KEY);
    } catch {
      return null;
    }
  }),
  save(value) {
    try {
      window.localStorage.setItem(DISPLAY_KEY, value);
    } catch {
      // With storage off, the view still changes for this visit.
    }
  },
});

/**
 * One file's bytes through the composer's upload path; the host claims it into the folder.
 * `held` collects the local upload ids so the caller lets them go after the claim.
 */
export async function uploadAvalonFile(
  environmentId: EnvironmentId,
  file: File,
  held: Set<string>,
  failed: string,
): Promise<AvalonAttachment> {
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
