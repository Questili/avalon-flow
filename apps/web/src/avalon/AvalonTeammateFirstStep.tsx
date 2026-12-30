import { useAtomValue } from "@effect/atom-react";
import { avalonReachableMainAgent } from "@t3tools/client-runtime/avalon/avalonAskRecord";
import {
  AVALON_ONBOARDING_COPY,
  avalonChiefChatted,
  avalonOnboardingDismissKey,
} from "@t3tools/client-runtime/avalon/avalonOnboarding";
import { avalonDirectory, avalonMeIn } from "@t3tools/client-runtime/avalon/avalonScreenState";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Option from "effect/Option";
import { useMessages } from "gt-react";
import { MessageSquareIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../components/ui/button";
import { toastManager } from "../components/ui/toast";
import { cn } from "../lib/utils";
import { avalonClient } from "./avalonClient";
import { isDismissedLocally, setDismissedLocally } from "./avalonOnboardingDismissed";
import { SPACE_RAISED } from "./space/surfaces";
import { useAvalonHost, useAvalonInbox } from "./useAvalonHost";
import { useAvalonOpenAgentChat, useAvalonOpenChat } from "./useAvalonOpenChat";
import { useAvalonOwnerLevel } from "./useAvalonOwnerLevel";
import type { AvalonWorkTarget } from "./useAvalonWork";

/** A new teammate's one first step, gone once they have written to the Chief of staff. */
function FirstStep(props: { readonly target: AvalonWorkTarget; readonly onDismiss: () => void }) {
  const { environmentId, orgId } = props.target;
  const m = useMessages();
  const openChat = useAvalonOpenChat();
  const openAgentChat = useAvalonOpenAgentChat();
  const inbox = useAvalonInbox();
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
      if (problem !== null) toastManager.add({ type: "error", title: problem });
    });
  };

  return (
    <section
      aria-label={m(AVALON_ONBOARDING_COPY.teammateTitle)}
      data-avalon-setup=""
      className={cn("flex items-center overflow-hidden rounded-xl pe-3", SPACE_RAISED)}
    >
      <button
        type="button"
        onClick={open}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-4 py-3 text-start outline-none ring-ring transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset"
      >
        <MessageSquareIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="flex min-w-0 flex-col">
          <span className="text-sm font-medium text-foreground">
            {m(AVALON_ONBOARDING_COPY.teammateTitle)}
          </span>
          <span className="text-xs text-muted-foreground">
            {m(AVALON_ONBOARDING_COPY.teammateDetail)}
          </span>
        </span>
      </button>
      <Button
        size="icon-xs"
        variant="ghost"
        className="ms-2"
        aria-label={m(AVALON_ONBOARDING_COPY.hideFromHome)}
        onClick={props.onDismiss}
      >
        <XIcon />
      </Button>
    </section>
  );
}

/** The same, once, for someone who doesn't run the company and hasn't put it away here. */
export function AvalonTeammateFirstStep(props: AvalonWorkTarget) {
  const owner = useAvalonOwnerLevel(props.environmentId);
  const me = avalonMeIn(useAvalonHost(), props.orgId);
  const [hidden, setHidden] = useState(false);
  if (owner || me === null || hidden) return null;
  const key = avalonOnboardingDismissKey(props.environmentId, props.orgId, me);
  if (isDismissedLocally(key)) return null;
  return (
    <FirstStep
      target={props}
      onDismiss={() => {
        setDismissedLocally(key);
        setHidden(true);
      }}
    />
  );
}
