import type { EnvironmentId } from "@t3tools/contracts";
import * as Clipboard from "expo-clipboard";

import { clearComposerDraft, getComposerDraftSnapshot } from "../../../state/use-composer-drafts";
import { avalonDraftKey } from "./avalonDraftKey";

/**
 * What the reader was writing in a chat they can no longer see: copied, then cleared, so it is
 * neither lost nor left behind in a box nobody can open. True when there was something.
 */
export function avalonRescueDraft(environmentId: EnvironmentId, orgId: string, chatId: string) {
  const key = avalonDraftKey(environmentId, orgId, chatId);
  const text = getComposerDraftSnapshot(key).text.trim();
  if (text === "") return false;
  void Clipboard.setStringAsync(text);
  clearComposerDraft(key);
  return true;
}
