import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { avalonReachableMainAgent } from "@t3tools/client-runtime/avalon/avalonAskRecord";
import {
  AVALON_ONBOARDING_COPY,
  avalonChiefChatted,
  avalonOnboardingDismissKey,
} from "@t3tools/client-runtime/avalon/avalonOnboarding";
import { avalonDirectory } from "@t3tools/client-runtime/avalon/avalonScreenState";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { environmentSession } from "../../state/session";
import { useAvalonOwnerLevel } from "./state/avalonChatOnly";
import { avalonClient } from "./state/avalonClient";
import { avalonJoinedNameAtom } from "./state/avalonJoin";
import {
  dismissAvalonOnboardingAtom,
  avalonOnboardingDismissedAtom,
} from "./state/avalonOnboardingDismissed";
import { useAvalonInboxOf } from "./state/useAvalonInbox";
import { useAvalonOpenAgentChat, useAvalonOpenChat } from "./state/useAvalonOpenChat";

/** A new teammate's one first step, gone once they have written to the Chief of staff. */
function FirstStep(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly onDismiss: () => void;
}) {
  const { environmentId, orgId } = props;
  const m = useMessages();
  const openChat = useAvalonOpenChat();
  const openAgentChat = useAvalonOpenAgentChat();
  const inbox = useAvalonInboxOf(environmentId);
  const leads = useAtomValue(avalonClient.leads({ environmentId, input: { orgId } }));
  const chief = avalonReachableMainAgent(Option.getOrNull(AsyncResult.value(leads)));
  if (chief === null || inbox.state._tag !== "ready") return null;
  const chatted = avalonChiefChatted(inbox.state.inbox.value.chats, {
    orgId,
    agentId: chief.agentId,
    me: avalonDirectory(inbox.host).me,
  });
  if (chatted) return null;

  const open = () => {
    const prompt = m(AVALON_ONBOARDING_COPY.chiefStarterPrompt);
    if (chief.chatId !== null) return openChat(environmentId, orgId, chief.chatId, prompt);
    void openAgentChat(environmentId, orgId, chief.agentId, prompt).then((problem) => {
      if (problem !== null) Dialog.alert(problem);
    });
  };

  return (
    <View className="mx-4 my-2 flex-row items-center overflow-hidden rounded-2xl border border-border-subtle bg-grouped-card">
      <Pressable
        accessibilityRole="button"
        onPress={open}
        className="flex-1 flex-row items-center gap-3 px-4 py-2.5 active:bg-subtle-strong"
      >
        <SymbolView name="text.bubble" size={17} tintColorClassName="accent-icon-muted" />
        <View className="flex-1">
          <Text textRole="body" className="font-t3-medium text-foreground">
            {m(AVALON_ONBOARDING_COPY.teammateTitle)}
          </Text>
          <Text textRole="caption" className="text-foreground-muted">
            {m(AVALON_ONBOARDING_COPY.teammateDetail)}
          </Text>
        </View>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={m(AVALON_ONBOARDING_COPY.hideFromHome)}
        hitSlop={8}
        onPress={props.onDismiss}
        className="mr-3 p-1 active:opacity-60"
      >
        <SymbolView name="xmark" size={14} tintColorClassName="accent-icon-muted" />
      </Pressable>
    </View>
  );
}

/** The same, once, for someone who doesn't run the company and hasn't put it away here. */
export function AvalonTeammateFirstStep(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly personId: string;
}) {
  const { environmentId, orgId, personId } = props;
  const session = useAtomValue(environmentSession.sessionStateValueAtom(environmentId));
  const ownerLevel = useAvalonOwnerLevel(environmentId, session);
  const dismissed = useAtomValue(avalonOnboardingDismissedAtom);
  const dismiss = useAtomSet(dismissAvalonOnboardingAtom);
  const joinedHere = useAtomValue(avalonJoinedNameAtom) === environmentId;
  const [gone, setGone] = useState(false);
  const key = avalonOnboardingDismissKey(environmentId, orgId, personId);
  if (ownerLevel || joinedHere || gone) return null;
  if (!AsyncResult.isSuccess(dismissed) || dismissed.value.has(key)) return null;
  return (
    <FirstStep
      environmentId={environmentId}
      orgId={orgId}
      onDismiss={() => {
        setGone(true);
        dismiss(key);
      }}
    />
  );
}
