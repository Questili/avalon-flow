import {
  AVALON_FILES,
  AVALON_FILES_MAX_BYTES,
  avalonFilesUploadRefused,
} from "@t3tools/client-runtime/avalon/avalonFiles";
import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts/chatAttachment";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { getMessages, type M } from "gt-react-native";
import type { ImagePickerAsset, ImagePickerResult } from "expo-image-picker";
import { Platform } from "react-native";

import {
  createComposerFileAttachment,
  removePickerCacheFiles,
  removePersistedComposerAttachmentFile,
  removeTemporaryCapture,
  type DraftComposerFileAttachment,
} from "../../../lib/composerImages";
import { beginForegroundHandoff } from "../../../lib/foreground-handoff";
import { uuidv4 } from "../../../lib/uuid";
import { avalonPickedPhotoName } from "./avalonPickedName";

export function* avalonFilesBatches<T>(picks: ReadonlyArray<T>) {
  for (let start = 0; start < picks.length; start += PROVIDER_SEND_TURN_MAX_ATTACHMENTS)
    yield { start, drafts: picks.slice(start, start + PROVIDER_SEND_TURN_MAX_ATTACHMENTS) };
}

/** Takes a photo in the app's own camera; null when the person backed out. */
export interface AvalonCapture {
  readonly capture: (maxVideoBytes: number) => Promise<ImagePickerResult | null>;
}

type Picked = { readonly uri: string; readonly name: string; readonly mimeType?: string };

/**
 * Files from the document picker, the photo library or the camera, kept byte for byte with their own name
 * and type: a company file is stored as chosen, never fitted the way chat photos are.
 */
export async function avalonFilesPick(
  from: "file" | "photo" | AvalonCapture,
  many = true,
): Promise<{
  readonly drafts: ReadonlyArray<DraftComposerFileAttachment>;
  readonly error: string | null;
}> {
  let picked: ReadonlyArray<Picked>;
  const m = await getMessages();
  const endHandoff = beginForegroundHandoff();
  try {
    picked =
      from === "file"
        ? await pickDocuments(many)
        : from === "photo"
          ? await pickLibrary(m, many)
          : await takePhoto(from, m);
  } catch (cause) {
    return { drafts: [], error: errorDisplayMessage(cause, m) ?? m(AVALON_FILES.uploadFailed) };
  } finally {
    endHandoff();
  }
  if (picked.length === 0) return { drafts: [], error: null };

  const drafts: Array<DraftComposerFileAttachment> = [];
  try {
    const { File } = await import("expo-file-system");
    const files = picked.map((asset) => ({
      uri: asset.uri,
      name: asset.name.trim() || "file",
      mimeType: asset.mimeType || "application/octet-stream",
      size: new File(asset.uri).size ?? 1,
    }));
    const refused = avalonFilesUploadRefused(files, m);
    if (refused !== null) return { drafts: [], error: refused };

    for (const file of files) {
      drafts.push(
        await createComposerFileAttachment({
          ...file,
          sizeBytes: null,
          maxBytes: AVALON_FILES_MAX_BYTES,
        }),
      );
    }
    return { drafts, error: null };
  } catch (cause) {
    await Promise.all(drafts.map((draft) => removePersistedComposerAttachmentFile(draft.fileUri)));
    return { drafts: [], error: errorDisplayMessage(cause, m) ?? m(AVALON_FILES.uploadFailed) };
  } finally {
    if (from === "file") await removePickerCacheFiles(picked.map((asset) => asset.uri));
    if (typeof from === "object") for (const one of picked) await removeTemporaryCapture(one.uri);
  }
}

async function pickDocuments(many: boolean): Promise<ReadonlyArray<Picked>> {
  const { getDocumentAsync } = await import("expo-document-picker");
  const result = await getDocumentAsync({ multiple: many, copyToCacheDirectory: true });
  return result.canceled ? [] : result.assets;
}

async function takePhoto(from: AvalonCapture, m: M): Promise<ReadonlyArray<Picked>> {
  const result = await from.capture(0);
  if (result === null || result.canceled) return [];
  // The camera names a photo by a random id, so it is named by when it was taken.
  return named(
    result.assets.map((asset) => ({ ...asset, fileName: null })),
    m,
  );
}

async function pickLibrary(m: M, many: boolean): Promise<ReadonlyArray<Picked>> {
  const picker = await import("expo-image-picker");
  const result = await picker.launchImageLibraryAsync({
    mediaTypes: ["images", "videos"],
    allowsMultipleSelection: many,
    selectionLimit: many ? 0 : 1,
    base64: false,
    quality: 1,
    shouldDownloadFromNetwork: true,
    // iOS otherwise hands back a JPEG transcode of HEIC photos.
    preferredAssetRepresentationMode: picker.UIImagePickerPreferredAssetRepresentationMode.Current,
  });
  return result.canceled ? [] : named(result.assets, m);
}

async function named(
  assets: ReadonlyArray<ImagePickerAsset>,
  m: M,
): Promise<ReadonlyArray<Picked>> {
  const { File } = await import("expo-file-system");
  const now = new Date();
  return assets.map((asset, index) => {
    const mimeType = asset.mimeType || new File(asset.uri).type || "application/octet-stream";
    return {
      uri: asset.uri,
      name: avalonPickedPhotoName({
        fileName: asset.fileName,
        mimeType,
        video: asset.type === "video",
        android: Platform.OS === "android",
        now,
        index,
        words: {
          photo: (when) => m(AVALON_FILES.photoName(when)),
          video: (when) => m(AVALON_FILES.videoName(when)),
        },
      }),
      mimeType,
    };
  });
}

const CACHE_FOLDER = "kin-files";
let cacheSwept = false;

/**
 * A file's bytes in this phone's cache, or null when the download failed or `signal` ended it.
 * The first download of a run clears copies an earlier run left behind.
 */
export async function avalonFilesDownload(
  url: string,
  signal: AbortSignal,
): Promise<{ readonly uri: string; readonly dispose: () => void } | null> {
  const { Directory, File, Paths } = await import("expo-file-system");
  const root = new Directory(Paths.cache, CACHE_FOLDER);
  if (!cacheSwept) {
    cacheSwept = true;
    try {
      if (root.exists) root.delete();
    } catch (cause) {
      console.warn("[avalon-files] could not clear earlier copies", cause);
    }
  }
  if (signal.aborted) return null;
  const directory = new Directory(root, uuidv4());
  const dispose = () => {
    if (directory.exists) directory.delete();
  };
  try {
    directory.create({ idempotent: true, intermediates: true });
    const local = await File.downloadFileAsync(url, new File(directory, "file"), { signal });
    if (signal.aborted) {
      dispose();
      return null;
    }
    return { uri: local.uri, dispose };
  } catch {
    dispose();
    return null;
  }
}

/** A note's words as a text file ready for Files' upload path. */
export async function avalonNoteDraft(name: string, text: string) {
  const { File, Paths } = await import("expo-file-system");
  const file = new File(Paths.cache, `note-${uuidv4()}.txt`);
  try {
    file.create();
    file.write(text);
    return await createComposerFileAttachment({
      uri: file.uri,
      name,
      mimeType: "text/plain",
      sizeBytes: null,
      maxBytes: AVALON_FILES_MAX_BYTES,
    });
  } finally {
    if (file.exists) file.delete();
  }
}
