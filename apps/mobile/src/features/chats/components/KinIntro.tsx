import { useNavigation } from "@react-navigation/native";
import {
  KIN_CONNECT_AI,
  KIN_INTRO_PROMPTS,
  KIN_INTRO_START_HINT,
  kinIntroSendsTo,
} from "@t3tools/client-runtime/kin/kinIntro";
import { KIN_CHAT_COPY } from "@t3tools/client-runtime/kin/kinChatFeed";
import { kinLeadNoModel } from "@t3tools/client-runtime/kin/kinLeadPresentation";
import { AuthProvidersManageScope, type EnvironmentId } from "@t3tools/contracts";
import { useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { EmptyState } from "../../../components/ui/EmptyState";
import { useEnvironmentScope } from "../../../state/session";
import { useKinAgentModelOptions } from "../KinAgentModelRow";

/** An agent's empty chat, or the place it will be, while no AI account can answer. */
export function KinConnectAi(props: {
  readonly environmentId: EnvironmentId;
  readonly agentName: string;
}) {
  const navigation = useNavigation();
  const m = useMessages();
  const canSignIn = useEnvironmentScope(props.environmentId, AuthProvidersManageScope);
  return (
    <EmptyState
      variant="plain"
      title={props.agentName}
      detail={m(canSignIn ? KIN_CONNECT_AI.detail : kinLeadNoModel(false).detail)}
      {...(canSignIn
        ? {
            actionLabel: m(KIN_CONNECT_AI.action),
            onAction: () => navigation.navigate("SettingsProviderAccounts"),
          }
        : {})}
    />
  );
}

/**
 * First run in the owner's chat with their lead: a few asks to start with, once it can answer.
 * Gone once the owner has sent anything (`kinIntroVisible`).
 */
export function KinIntro(props: {
  readonly environmentId: EnvironmentId;
  readonly agentName: string;
  readonly onSend: (text: string) => void;
  readonly onStart: (text: string) => void;
}) {
  const { checking, modelOptions } = useKinAgentModelOptions(props.environmentId);
  const canSignIn = useEnvironmentScope(props.environmentId, AuthProvidersManageScope);
  return (
    <View className="w-full max-w-[520px] self-center">
      {canSignIn && !checking && modelOptions.length === 0 ? (
        <KinConnectAi environmentId={props.environmentId} agentName={props.agentName} />
      ) : (
        <View className="items-center gap-5 px-8 py-8">
          <Text textRole="title" className="text-center font-t3-bold text-foreground">
            {KIN_CHAT_COPY.sayHello(props.agentName)}
          </Text>
          <View className="flex-row flex-wrap justify-center gap-2">
            {KIN_INTRO_PROMPTS.map((prompt) => (
              <Button
                key={prompt.text}
                tone="secondary"
                size="compact"
                label={prompt.label}
                accessibilityHint={
                  prompt.send ? kinIntroSendsTo(props.agentName) : KIN_INTRO_START_HINT
                }
                onPress={() => (prompt.send ? props.onSend : props.onStart)(prompt.text)}
              />
            ))}
          </View>
        </View>
      )}
    </View>
  );
}
