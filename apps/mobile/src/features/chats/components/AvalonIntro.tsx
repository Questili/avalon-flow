import { useNavigation } from "@react-navigation/native";
import {
  AVALON_CONNECT_AI,
  AVALON_INTRO_PROMPTS,
  AVALON_INTRO_START_HINT,
  avalonIntroSendsTo,
} from "@t3tools/client-runtime/avalon/avalonIntro";
import { AVALON_CHAT_COPY } from "@t3tools/client-runtime/avalon/avalonChatFeed";
import { avalonLeadNoModel } from "@t3tools/client-runtime/avalon/avalonLeadPresentation";
import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { EmptyState } from "../../../components/ui/EmptyState";
import { useComposerDraft } from "../../../state/use-composer-drafts";
import { useEnvironmentScope } from "../../../state/session";
import { useAvalonAgentModelOptions } from "../AvalonAgentModelRow";

/** An agent's empty chat, or the place it will be, while no AI account can answer. */
export function AvalonConnectAi(props: {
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
      detail={m(canSignIn ? AVALON_CONNECT_AI.detail : avalonLeadNoModel(false).detail)}
      {...(canSignIn
        ? {
            actionLabel: m(AVALON_CONNECT_AI.action),
            onAction: () => navigation.navigate("SettingsProviderAccounts"),
          }
        : {})}
    />
  );
}

/**
 * First run in the owner's chat with their lead: a few asks to start with, once it can answer.
 * Gone once the owner has sent anything (`avalonIntroVisible`).
 */
export function AvalonIntro(props: {
  readonly environmentId: EnvironmentId;
  readonly agentName: string;
  readonly draftKey?: string;
  readonly onSend: (text: string) => void;
  readonly onStart: (text: string) => void;
}) {
  const { checking, modelOptions } = useAvalonAgentModelOptions(props.environmentId);
  const canSignIn = useEnvironmentScope(props.environmentId, AuthProvidersManageScope);
  const draft = useComposerDraft(props.draftKey ?? "__avalon_intro_none__");
  const hasDraft =
    props.draftKey !== undefined && (draft.text.trim().length > 0 || draft.attachments.length > 0);
  const needsAi = canSignIn && !checking && modelOptions.length === 0;
  if (!needsAi && hasDraft) return null;
  return (
    <View className="w-full max-w-[520px] self-center">
      {needsAi ? (
        <AvalonConnectAi environmentId={props.environmentId} agentName={props.agentName} />
      ) : (
        <View className="items-center gap-5 px-8 py-8">
          <Text textRole="title" className="text-center font-t3-bold text-foreground">
            {AVALON_CHAT_COPY.sayHello(props.agentName)}
          </Text>
          <View className="flex-row flex-wrap justify-center gap-2">
            {AVALON_INTRO_PROMPTS.map((prompt) => (
              <Button
                key={prompt.text}
                tone="secondary"
                size="compact"
                label={prompt.label}
                accessibilityHint={
                  prompt.send ? avalonIntroSendsTo(props.agentName) : AVALON_INTRO_START_HINT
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
