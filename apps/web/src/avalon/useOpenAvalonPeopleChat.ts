import { avalonPeopleChatProblem } from "@t3tools/client-runtime/avalon/avalonPeopleChat";
import { runAvalonCommand } from "@t3tools/client-runtime/avalon/avalonRunCommand";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { useNavigate } from "@tanstack/react-router";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { avalonClient } from "./avalonClient";
import type { AvalonPeopleChatTarget } from "./avalonPeoplePickerState";

/** Opens the viewer's chat with a teammate, made the first time; the problem when it can't. */
export function useOpenAvalonPeopleChat() {
  const navigate = useNavigate();
  return async (target: AvalonPeopleChatTarget & { readonly personId: AvalonPersonId }) => {
    const result = await runAvalonCommand(appAtomRegistry, avalonClient.chatWithPerson, {
      environmentId: target.environmentId,
      input: { orgId: target.orgId, personId: target.personId },
    });
    if (result._tag !== "Success") return avalonPeopleChatProblem(squashAtomCommandFailure(result));
    void navigate({
      to: "/avalon/$environmentId/$orgId/$chatId",
      params: {
        environmentId: target.environmentId,
        orgId: target.orgId,
        chatId: result.value.chatId,
      },
    });
    return null;
  };
}
