import { KIN_BILLS } from "@t3tools/client-runtime/kin/kinBills";
import { kinPickPhotosAtom } from "@t3tools/client-runtime/kin/kinDraft";
import type { EnvironmentId, KinAgentId, KinOrgId } from "@t3tools/contracts";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { kinDraftKey } from "./kinDraft";
import { useKinOpenAgentChat } from "./useKinOpenChat";

/**
 * Adding bills: the viewer's chat with the agent that reads them, made the first time, with
 * "Bills to add" in its box and its file picker opening. Nothing is sent until the person sends it.
 */
export function useKinOpenBillsChat() {
  const openAgentChat = useKinOpenAgentChat();
  return (environmentId: EnvironmentId, orgId: KinOrgId, agentId: KinAgentId) =>
    openAgentChat(environmentId, orgId, agentId, KIN_BILLS.composer, (chatId) =>
      appAtomRegistry.set(kinPickPhotosAtom(kinDraftKey(environmentId, orgId, chatId)), true),
    );
}
