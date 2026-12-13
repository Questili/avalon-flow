import { kinChatDraftLine } from "@t3tools/client-runtime/kin/kinChatListRows";
import type { EnvironmentId } from "@t3tools/contracts";
import { useMessages } from "gt-react-native";

import { useComposerDraft } from "../../../state/use-composer-drafts";
import { kinDraftKey } from "./kinDraftKey";

/** What this person typed in a chat and hasn't sent, as its row shows it; null when the box is empty. */
export function useKinChatDraftLine(
  environmentId: EnvironmentId,
  orgId: string,
  chatId: string,
): string | null {
  const draft = useComposerDraft(kinDraftKey(environmentId, orgId, chatId));
  return kinChatDraftLine(draft, useMessages());
}
