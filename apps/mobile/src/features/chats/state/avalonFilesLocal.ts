import {
  AVALON_FILES,
  AVALON_FILES_MAX_BYTES,
  avalonFilesUploadRefused,
} from "@t3tools/client-runtime/avalon/avalonFiles";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts";
import { getMessages, msg, type M } from "gt-react-native";
import { Platform } from "react-native";

import {
  createComposerFileAttachment,
  removeDocumentPickerCacheFiles,
  removePersistedComposerAttachmentFile,
  type DraftComposerFileAttachment,
} from "../../../lib/composerImages";
import { beginForegroundHandoff } from "../../../lib/foreground-handoff";
import { uuidv4 } from "../../../lib/uuid";
import { avalonPickedPhotoName } from "./avalonPickedName";

type Picked = { readonly uri: string; readonly name: string; readonly mimeType?: string };

/**
 * Files from the document picker or the photo library, kept byte for byte with their own name
 * and type: a company file is stored as chosen, never fitted the way chat photos are.
 */
export async function avalonFilesPick(from: "file" | "photo"): Promise<{
  readonly drafts: ReadonlyArray<DraftComposerFileAttachment>;
  readonly error: string | null;
}> {
  let picked: ReadonlyArray<Picked>;
  const m = await getMessages();
  const endHandoff = beginForegroundHandoff();
  try {
    picked = from === "file" ? await pickDocuments() : await pickLibrary(m);
  } catch (cause) {
    return { drafts: [], error: errorDisplayMessage(cause, m) ?? m(AVALON_FILES.uploadFailed) };
  } finally {
    endHandoff();
  }
  if (picked.length === 0) return { drafts: [], error: null };

  const drafts: Array<DraftComposerFileAttachment> = [];
  try {
    if (picked.length > PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
      return {
        drafts: [],
        error: m(
          msg`Nothing was uploaded. Choose up to ${{ max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }} files at a time.`,
        ),
      };
    }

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
    if (from === "file") await removeDocumentPickerCacheFiles(picked.map((asset) => asset.uri));
  }
}

async function pickDocuments(): Promise<ReadonlyArray<Picked>> {
  const { getDocumentAsync } = await import("expo-document-picker");
  const result = await getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
  return result.canceled ? [] : result.assets;
}

async function pickLibrary(m: M): Promise<ReadonlyArray<Picked>> {
  const picker = await import("expo-image-picker");
  const { File } = await import("expo-file-system");
  const result = await picker.launchImageLibraryAsync({
    mediaTypes: ["images", "videos"],
    allowsMultipleSelection: true,
    selectionLimit: PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
    base64: false,
    quality: 1,
    shouldDownloadFromNetwork: true,
    // iOS otherwise hands back a JPEG transcode of HEIC photos.
    preferredAssetRepresentationMode: picker.UIImagePickerPreferredAssetRepresentationMode.Current,
  });
  if (result.canceled) return [];
  const now = new Date();
  return result.assets.map((asset, index) => {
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

const CACHE_FOLDER = "avalon-files";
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
