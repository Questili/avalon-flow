import { AVALON_BILLS } from "@t3tools/client-runtime/avalon/avalonBills";
import { avalonPickPhotosAtom } from "@t3tools/client-runtime/avalon/avalonDraft";
import type { AvalonAgentId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { avalonDraftKey } from "./avalonDraft";
import { useAvalonOpenAgentChat } from "./useAvalonOpenChat";

/**
 * Adding bills: the viewer's chat with the agent that reads them, made the first time, with
 * "Bills to add" in its box and its file picker opening. Nothing is sent until the person sends it.
 */
export function useAvalonOpenBillsChat() {
  const openAgentChat = useAvalonOpenAgentChat();
  return (environmentId: EnvironmentId, orgId: AvalonOrgId, agentId: AvalonAgentId) =>
    openAgentChat(environmentId, orgId, agentId, AVALON_BILLS.composer, (chatId) =>
      appAtomRegistry.set(avalonPickPhotosAtom(avalonDraftKey(environmentId, orgId, chatId)), true),
    );
}
