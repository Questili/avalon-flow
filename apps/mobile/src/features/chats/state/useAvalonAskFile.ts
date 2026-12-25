import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS as MAX, type ServerConfig } from "@t3tools/contracts";
import { useGT } from "gt-react-native";

import * as Dialog from "../../../components/ui/Dialog";
import {
  pickComposerFiles,
  pickComposerMedia,
  removePersistedComposerAttachmentFile,
  type ComposerMediaSource,
} from "../../../lib/composerImages";
import { startComposerDraftOperation } from "../../../state/composerDraftOperations";
import { loadResizeImageAttachments } from "../../../state/preferences";
import { replaceComposerDraftAttachments } from "../../../state/use-composer-drafts";

interface AskFilePicker {
  readonly draftKey: string;
  readonly serverConfig: ServerConfig | null;
  readonly locked: boolean;
}
type From = "files" | ComposerMediaSource;

/**
 * Picks the one file an ask's attach input takes; a new pick takes the old one's place. The
 * pickers are a chat's, which fill what `existingCount` leaves of a message's room: one place for
 * a photo. The system's file picker can't be held to one, so it gets two, and two are refused
 * whole rather than one of them being chosen for the person.
 */
export function useAvalonAskFile(props: AskFilePicker) {
  const gt = useGT();
  return (from: From) => pickAskFile(props, from, gt);
}

async function pickAskFile(props: AskFilePicker, from: From, gt: ReturnType<typeof useGT>) {
  const { draftKey, serverConfig, locked } = props;
  if (locked) return;
  const failed = gt`Could not attach file`;
  const maxBytes = serverConfig?.environment.capabilities.fileAttachments?.maxUploadBytes;
  if (from === "files" && maxBytes === undefined) {
    Dialog.alert(failed, gt`This server does not support file attachments.`);
    return;
  }
  // The question may be answered or left while the picker is up.
  const operation = startComposerDraftOperation(draftKey);
  try {
    const resizeImages = await loadResizeImageAttachments();
    const { picked, error } =
      from === "files"
        ? await pickComposerFiles({ existingCount: MAX - 2, maxBytes, resizeImages }).then(
            (result) => ({ picked: result.files, error: result.error }),
          )
        : await pickComposerMedia({
            existingCount: MAX - 1,
            source: from,
            maxVideoBytes: maxBytes,
            resizeImages,
          }).then((result) => ({ picked: result.attachments, error: result.error }));
    const [file] = picked;
    // A file beside an error was picked with another that couldn't be read.
    if (operation.signal.aborted || picked.length > 1 || (file !== undefined && error !== null)) {
      await Promise.all(
        picked.flatMap((one) =>
          one.fileUri ? [removePersistedComposerAttachmentFile(one.fileUri)] : [],
        ),
      );
      if (!operation.signal.aborted)
        Dialog.alert(failed, gt`This question takes one file. Pick just one.`);
      return;
    }
    if (error !== null) Dialog.alert(failed, error);
    if (file !== undefined) replaceComposerDraftAttachments(draftKey, [file]);
  } finally {
    operation.finish();
  }
}
