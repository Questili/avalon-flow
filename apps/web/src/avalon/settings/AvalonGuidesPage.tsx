import { useAtomValue } from "@effect/atom-react";
import { avalonReachableMainAgent } from "@t3tools/client-runtime/avalon/avalonAskRecord";
import {
  AVALON_GUIDE_COPY,
  avalonGuideTopicById,
  avalonGuideTopicsForRole,
  type AvalonGuideActionTarget,
  type AvalonGuideTopicId,
} from "@t3tools/client-runtime/avalon/avalonGuides";
import { useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import * as Option from "effect/Option";
import { useMessages } from "gt-react";
import { ArrowUpRightIcon, MessageSquareIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { toastManager } from "../../components/ui/toast";
import { cn } from "../../lib/utils";
import { isChatOnlySession } from "../avalonChatOnlySession";
import { avalonClient } from "../avalonClient";
import { avalonDestinationLink } from "../avalonListSwitch";
import { AvalonOwnerSetupChecklist } from "../AvalonOnboardingCard";
import { avalonSettingsFindIn, openAvalonSettings } from "../avalonSettingsAddress";
import { useAvalonOpenAgentChat } from "../useAvalonOpenChat";
import { useAvalonOwnerLevel, useAvalonSeesClients } from "../useAvalonOwnerLevel";
import { AvalonGetHelpPanel } from "./AvalonGetHelp";
import { AvalonSettingsPage, AvalonSettingsSection } from "./AvalonSettingsLayout";
import type { AvalonSettingsTarget } from "./avalonSettingsTarget";

/** Settings › Help & guides: six plain-language topics, live setup checklist, Chief prompts & Support. */
export function AvalonGuidesPage(props: AvalonSettingsTarget) {
  const m = useMessages();
  const router = useRouter();
  const navigate = useNavigate();
  const openAgentChat = useAvalonOpenAgentChat();
  const ownerLevel = useAvalonOwnerLevel(props.environmentId);
  const seesClients = useAvalonSeesClients(props.environmentId);
  const computer = !isChatOnlySession();

  const initialFind = useLocation({
    select: (location) => avalonSettingsFindIn(location.searchStr),
  });
  const [selectedId, setSelectedId] = useState<AvalonGuideTopicId>(
    () => avalonGuideTopicById(initialFind).id,
  );
  const topics = avalonGuideTopicsForRole({
    ownerLevel,
    computer,
    seesClients: ownerLevel || seesClients,
  });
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
      case "settings:check-ins":
        openAvalonSettings(router.history, "check-ins");
        return;
      case "settings:connections":
        openAvalonSettings(router.history, "connections");
        return;
      case "settings:sections":
        openAvalonSettings(router.history, "sections");
        return;
      case "settings:team":
        openAvalonSettings(router.history, "team");
        return;
      case "settings:notifications":
        openAvalonSettings(router.history, "notifications");
        return;
      case "settings:providers":
        void navigate({ to: "/settings/providers" });
        return;
      case "place:tasks":
        void navigate(avalonDestinationLink("tasks", props));
        return;
      case "place:money":
        void navigate(avalonDestinationLink("money", props));
        return;
      case "place:clients":
        void navigate(avalonDestinationLink("clients", props));
        return;
    }
  };

  const askChief = (prompt: string) => {
    if (chiefAgentId === null) {
      toastManager.add({ type: "info", title: m(AVALON_GUIDE_COPY.chiefUnavailable) });
      return;
    }
    void openAgentChat(props.environmentId, props.orgId, chiefAgentId, prompt).then((problem) => {
      if (problem !== null) toastManager.add({ type: "error", title: problem });
    });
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
                  ? "border-foreground/20 bg-foreground text-background"
                  : "border-border bg-background text-muted-foreground hover:bg-accent/50 hover:text-foreground",
              )}
            >
              {m(item.title)}
            </button>
          );
        })}
      </div>

      {topic.id === "getting-started" && ownerLevel ? (
        <AvalonOwnerSetupChecklist target={props} inGuides />
      ) : null}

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
