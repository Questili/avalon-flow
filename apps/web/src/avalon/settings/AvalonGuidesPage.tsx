import { useAtomValue } from "@effect/atom-react";
import { avalonReachableMainAgent } from "@t3tools/client-runtime/avalon/avalonAskRecord";
import {
  AVALON_GUIDE_COPY,
  avalonGuideTopicById,
  avalonGuideTopicsForRole,
  type AvalonGuideActionTarget,
  type AvalonGuideTopicId,
} from "@t3tools/client-runtime/avalon/avalonGuides";
import { avalonLeadNoModel } from "@t3tools/client-runtime/avalon/avalonLeadPresentation";
import { useAvalonAskOnceMade } from "@t3tools/client-runtime/avalon/react/avalonFirstAgentHooks";
import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import { useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Option from "effect/Option";
import { useMessages } from "gt-react";
import { ArrowUpRightIcon, MessageSquareIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { toastManager } from "../../components/ui/toast";
import { cn } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useEnvironmentScope } from "../../state/session";
import { isChatOnlySession } from "../avalonChatOnlySession";
import { avalonClient } from "../avalonClient";
import { useAvalonFirstAgent } from "../AvalonFirstAgent";
import { avalonAiAccountsAtom } from "../avalonNavSpaces";
import { avalonSettingsFindIn, openAvalonSettings } from "../avalonSettingsAddress";
import { useAvalonOpenAgentChat } from "../useAvalonOpenChat";
import { useAvalonOwnerLevel } from "../useAvalonOwnerLevel";
import { AvalonGetHelpPanel } from "./AvalonGetHelp";
import { AvalonSettingsPage, AvalonSettingsSection } from "./AvalonSettingsLayout";
import type { AvalonSettingsTarget } from "./avalonSettingsTarget";

/** Settings › Help & guides: plain-language topics, Chief prompts & Support. */
export function AvalonGuidesPage(props: AvalonSettingsTarget) {
  const m = useMessages();
  const router = useRouter();
  const navigate = useNavigate();
  const openAgentChat = useAvalonOpenAgentChat();
  const ownerLevel = useAvalonOwnerLevel(props.environmentId);
  const computer = !isChatOnlySession();
  // Made here too: someone who connected an AI account from Help may not go by Home.
  const first = useAvalonFirstAgent(props, true);
  const needsAi = first?._tag === "account";
  const canSignIn = useEnvironmentScope(props.environmentId, AuthProvidersManageScope);

  const initialFind = useLocation({
    select: (location) => avalonSettingsFindIn(location.searchStr),
  });
  const [selectedId, setSelectedId] = useState<AvalonGuideTopicId>(
    () => avalonGuideTopicById(initialFind).id,
  );
  const topics = avalonGuideTopicsForRole({ ownerLevel, computer });
  const topic = topics.find((item) => item.id === selectedId) ?? topics[0]!;

  const leadsResult = useAtomValue(
    avalonClient.leads({ environmentId: props.environmentId, input: { orgId: props.orgId } }),
  );
  const chiefAgentId =
    avalonReachableMainAgent(Option.getOrNull(AsyncResult.value(leadsResult)))?.agentId ?? null;
  // Only an owner can add a missing Chief; anyone else sees prompts they can actually send.
  const offersPrompts = topic.prompts.length > 0 && (ownerLevel || chiefAgentId !== null);

  const openAction = (target: AvalonGuideActionTarget) => {
    switch (target) {
      case "settings:company":
        openAvalonSettings(router.history, "company");
        return;
      case "settings:agents":
        openAvalonSettings(router.history, "agents");
        return;
      case "settings:rules":
        openAvalonSettings(router.history, "rules");
        return;
      case "scheduled":
        void navigate({
          to: "/avalon/$environmentId/$orgId/scheduled",
          params: { environmentId: props.environmentId, orgId: props.orgId },
        });
        return;
      case "settings:connections":
        openAvalonSettings(router.history, "connections");
        return;
      case "settings:team":
        openAvalonSettings(router.history, "team");
        return;
      case "settings:notifications":
        openAvalonSettings(router.history, "notifications");
        return;
      case "settings:providers":
        openAvalonSettings(router.history, "providers");
        return;
    }
  };

  const askOnceMade = useAvalonAskOnceMade(
    chiefAgentId,
    first,
    (agentId, words) =>
      void openAgentChat(props.environmentId, props.orgId, agentId, words).then((problem) => {
        if (problem !== null) toastManager.add({ type: "error", title: problem });
      }),
    (problem) => toastManager.add({ type: "error", title: problem }),
  );
  const askChief = (prompt: string) => {
    if (chiefAgentId === null && (first === null || needsAi)) {
      // The sheet says why, and goes back to this page.
      if (needsAi && canSignIn)
        appAtomRegistry.set(avalonAiAccountsAtom, {
          environmentId: props.environmentId,
          orgId: props.orgId,
        });
      else
        toastManager.add({
          type: "info",
          title: m(needsAi ? avalonLeadNoModel(false).detail : AVALON_GUIDE_COPY.chiefUnavailable),
        });
      return;
    }
    askOnceMade(prompt);
  };

  return (
    <AvalonSettingsPage purpose={m(AVALON_GUIDE_COPY.subtitle)}>
      <div
        className="flex flex-wrap gap-1.5"
        role="tablist"
        aria-label={m(AVALON_GUIDE_COPY.title)}
      >
        {topics.map((item) => {
          const active = item.id === topic.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSelectedId(item.id)}
              className={cn(
                "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                active
                  ? "border-border bg-input text-foreground"
                  : "border-border bg-background text-muted-foreground hover:bg-accent/50 hover:text-foreground",
              )}
            >
              {m(item.title)}
            </button>
          );
        })}
      </div>

      <AvalonSettingsSection title={m(topic.title)} description={m(topic.summary)}>
        <div className="flex flex-col gap-4 p-4">
          <ul className="flex list-disc flex-col gap-2 ps-5 text-sm text-foreground/90">
            {topic.bullets.map((bullet) => (
              <li key={bullet} className="text-pretty">
                {m(bullet)}
              </li>
            ))}
          </ul>

          {topic.actions.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {topic.actions.map((action) => (
                <Button
                  key={action.target}
                  size="sm"
                  variant="outline"
                  onClick={() => openAction(action.target)}
                >
                  <span>{m(action.label)}</span>
                  <ArrowUpRightIcon />
                </Button>
              ))}
            </div>
          ) : null}

          {offersPrompts ? (
            <div className="flex flex-col gap-2 border-t border-border/60 pt-3">
              <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <MessageSquareIcon aria-hidden className="size-3.5" />
                <span>{m(AVALON_GUIDE_COPY.askChiefHeading)}</span>
              </p>
              <div className="flex flex-wrap gap-2">
                {topic.prompts.map((item) => (
                  <Button
                    key={item.id}
                    size="sm"
                    variant="secondary"
                    onClick={() => askChief(m(item.prompt))}
                  >
                    {m(item.label)}
                  </Button>
                ))}
              </div>
            </div>
          ) : null}

          {topic.id === "support" ? (
            <div className="border-t border-border/60 pt-3">
              <AvalonGetHelpPanel target={props} />
            </div>
          ) : null}
        </div>
      </AvalonSettingsSection>
    </AvalonSettingsPage>
  );
}
