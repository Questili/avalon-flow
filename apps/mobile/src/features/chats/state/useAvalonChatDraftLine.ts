import { avalonChatDraftLine } from "@t3tools/client-runtime/avalon/avalonChatListRows";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useMessages } from "gt-react-native";

import { useComposerDraft } from "../../../state/use-composer-drafts";
import { avalonDraftKey } from "./avalonDraftKey";

/** What this person typed in a chat and hasn't sent, as its row shows it; null when the box is empty. */
export function useAvalonChatDraftLine(
  environmentId: EnvironmentId,
  orgId: string,
  chatId: string,
): string | null {
  const draft = useComposerDraft(avalonDraftKey(environmentId, orgId, chatId));
  return avalonChatDraftLine(draft, useMessages());
}
