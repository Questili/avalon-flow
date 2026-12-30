import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import {
  clearComposerDraft,
  getComposerDraftSnapshot,
  setComposerDraftText,
} from "../../../state/use-composer-drafts";
import { avalonDraftKey } from "./avalonDraftKey";

export type AvalonRescueDraftResult =
  | { readonly _tag: "empty" }
  | { readonly _tag: "aborted" }
  | { readonly _tag: "copied" }
  | {
      readonly _tag: "copiedTextKeptAttachments";
      readonly attachmentCount: number;
      readonly discard: () => void;
    }
  | {
      readonly _tag: "copyFailed";
      readonly text: string;
      readonly attachmentCount: number;
      readonly retryCopy: () => Promise<AvalonRescueDraftResult>;
      readonly discard: () => void;
    }
  | {
      readonly _tag: "attachmentsOnly";
      readonly attachmentCount: number;
      readonly discard: () => void;
    };

export interface AvalonRescueDraftOptions {
  readonly copyText?: (text: string) => Promise<boolean>;
  /** Checked after clipboard write resolves, before clearing any saved text. */
  readonly shouldClear?: () => boolean;
}

const copyToDeviceClipboard = async (text: string): Promise<boolean> => {
  const { tryCopyTextWithHaptic } = await import("../../../lib/copyTextWithHaptic");
  return tryCopyTextWithHaptic(text, { target: "avalon-draft" });
};

/**
 * Rescues what the reader was writing in a chat they can no longer see. Text is cleared only after
 * the clipboard write confirms success and the caller is still active; attachments are never wiped
 * automatically.
 */
export async function avalonRescueDraft(
  environmentId: EnvironmentId,
  orgId: string,
  chatId: string,
  options?: AvalonRescueDraftOptions,
): Promise<AvalonRescueDraftResult> {
  const copyText = options?.copyText ?? copyToDeviceClipboard;
  const shouldClear = options?.shouldClear ?? (() => true);
  const key = avalonDraftKey(environmentId, orgId, chatId);
  const snapshot = getComposerDraftSnapshot(key);
  const text = snapshot.text.trim();
  const attachmentCount = snapshot.attachments.length;
  const discard = () => clearComposerDraft(key);
  if (text === "" && attachmentCount === 0) return { _tag: "empty" };
  if (text === "") return { _tag: "attachmentsOnly", attachmentCount, discard };

  let copied = false;
  try {
    copied = (await copyText(text)) !== false;
  } catch {
    copied = false;
  }
  if (!copied) {
    return {
      _tag: "copyFailed",
      text,
      attachmentCount,
      // Manual retry from the alert runs after the lost chat unmounts, so it always clears on success.
      retryCopy: () => avalonRescueDraft(environmentId, orgId, chatId, { copyText }),
      discard,
    };
  }
  if (shouldClear() !== true) return { _tag: "aborted" };

  const latest = getComposerDraftSnapshot(key);
  if (latest.attachments.length > 0) {
    if (latest.text.trim() === text) setComposerDraftText(key, "");
    return {
      _tag: "copiedTextKeptAttachments",
      attachmentCount: latest.attachments.length,
      discard,
    };
  }
  if (latest.text.trim() === text) clearComposerDraft(key);
  return { _tag: "copied" };
}
