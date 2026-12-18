import { kinPeopleChatProblem } from "@t3tools/client-runtime/kin/kinPeopleChat";
import { runKinCommand } from "@t3tools/client-runtime/kin/kinRunCommand";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { KinPersonId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { kinClient } from "./kinClient";
import type { KinPeopleChatTarget } from "./kinPeoplePickerState";

/** Opens the viewer's chat with a teammate, made the first time; the problem when it can't. */
export function useOpenKinPeopleChat() {
  const navigate = useNavigate();
  return async (target: KinPeopleChatTarget & { readonly personId: KinPersonId }) => {
    const result = await runKinCommand(appAtomRegistry, kinClient.chatWithPerson, {
      environmentId: target.environmentId,
      input: { orgId: target.orgId, personId: target.personId },
    });
    if (result._tag !== "Success") return kinPeopleChatProblem(squashAtomCommandFailure(result));
    void navigate({
      to: "/kin/$environmentId/$orgId/$chatId",
      params: {
        environmentId: target.environmentId,
        orgId: target.orgId,
        chatId: result.value.chatId,
      },
    });
    return null;
  };
}
