import { useIsFocused, useNavigation } from "@react-navigation/native";
import { makeKinFirstAgentHook } from "@t3tools/client-runtime/kin/react/kinFirstAgentHooks";
import type { KinScreenTarget } from "@t3tools/client-runtime/kin/kinScreenReads";
import { AuthProvidersManageScope } from "@t3tools/contracts";

import { useEnvironmentScope } from "../../../state/session";
import { useAtomCommand } from "../../../state/use-atom-command";
import { kinPickedModel, useKinAgentModelOptions } from "../KinAgentModelRow";
import { kinClient, refreshKinAgents } from "./kinClient";

const useKinFirstAgentHere = makeKinFirstAgentHook({ kinClient, refreshKinAgents, useAtomCommand });

/** A new company's first agent on its way, and its chat opened once it is there. */
export function useKinFirstAgent(target: KinScreenTarget) {
  const navigation = useNavigation();
  // Settings may be open over Chats to sign an account in; the chat opens once it is closed.
  const focused = useIsFocused();
  const { modelOptions, checking } = useKinAgentModelOptions(target.environmentId);
  // The host tells a phone that can't sign accounts in of none, so there is no answer to wait for.
  const canSignIn = useEnvironmentScope(target.environmentId, AuthProvidersManageScope);
  return useKinFirstAgentHere(
    target,
    {
      offered: focused ? modelOptions.map((option) => option.selection) : [],
      withMediumEffort: (selection) => kinPickedModel(modelOptions, selection),
      checking: checking && canSignIn,
    },
    (chatId) => navigation.navigate("KinChat", { ...target, chatId }),
  );
}
