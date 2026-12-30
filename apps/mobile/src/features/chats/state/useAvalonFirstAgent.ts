import { useIsFocused, useNavigation } from "@react-navigation/native";
import { makeAvalonFirstAgentHook } from "@t3tools/client-runtime/avalon/react/avalonFirstAgentHooks";
import type { AvalonScreenTarget } from "@t3tools/client-runtime/avalon/avalonScreenReads";
import { AuthProvidersManageScope } from "@t3tools/contracts/auth";

import { useEnvironmentScope } from "../../../state/session";
import { useAtomCommand } from "../../../state/use-atom-command";
import { avalonPickedModel, useAvalonAgentModelOptions } from "../AvalonAgentModelRow";
import { avalonClient, refreshAvalonAgents } from "./avalonClient";

const useAvalonFirstAgentHere = makeAvalonFirstAgentHook({
  avalonClient,
  refreshAvalonAgents,
  useAtomCommand,
});

/** A new company's first agent on its way, and its chat opened once it is there. */
export function useAvalonFirstAgent(
  target: AvalonScreenTarget,
  /** Stays where the person is, who is choosing a Space and never asked for the chat. */
  quiet = false,
) {
  const navigation = useNavigation();
  // Settings may be open over Chats to sign an account in; the chat opens once it is closed.
  const focused = useIsFocused();
  const { modelOptions, checking } = useAvalonAgentModelOptions(target.environmentId);
  // The host tells a phone that can't sign accounts in of none, so there is no answer to wait for.
  const canSignIn = useEnvironmentScope(target.environmentId, AuthProvidersManageScope);
  return useAvalonFirstAgentHere(
    target,
    {
      offered: focused ? modelOptions.map((option) => option.selection) : [],
      withMediumEffort: (selection) => avalonPickedModel(modelOptions, selection),
      checking: checking && canSignIn,
    },
    (chatId) => {
      if (!quiet) navigation.navigate("AvalonChat", { ...target, chatId });
    },
  );
}
