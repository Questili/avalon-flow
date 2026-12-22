import { useAtomValue } from "@effect/atom-react";
import { kinReachableMainAgent } from "@t3tools/client-runtime/kin/kinAskRecord";
import {
  KIN_GUIDE_COPY,
  kinGuideTopicById,
  kinGuideTopicsForRole,
  type KinGuideActionTarget,
  type KinGuideTopicId,
} from "@t3tools/client-runtime/kin/kinGuides";
import { useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import * as Option from "effect/Option";
import { useMessages } from "gt-react";
import { ArrowUpRightIcon, MessageSquareIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { toastManager } from "../../components/ui/toast";
import { cn } from "../../lib/utils";
import { isChatOnlySession } from "../kinChatOnlySession";
import { kinClient } from "../kinClient";
import { kinDestinationLink } from "../kinListSwitch";
import { KinOwnerSetupChecklist } from "../KinOnboardingCard";
import { kinSettingsFindIn, openKinSettings } from "../kinSettingsAddress";
import { useKinOpenAgentChat } from "../useKinOpenChat";
import { useKinOwnerLevel, useKinSeesClients } from "../useKinOwnerLevel";
import { KinGetHelpPanel } from "./KinGetHelp";
import { KinSettingsPage, KinSettingsSection } from "./KinSettingsLayout";
import type { KinSettingsTarget } from "./kinSettingsTarget";

/** Settings › Help & guides: six plain-language topics, live setup checklist, Chief prompts & Support. */
export function KinGuidesPage(props: KinSettingsTarget) {
  const m = useMessages();
  const router = useRouter();
  const navigate = useNavigate();
  const openAgentChat = useKinOpenAgentChat();
  const ownerLevel = useKinOwnerLevel(props.environmentId);
  const seesClients = useKinSeesClients(props.environmentId);
  const computer = !isChatOnlySession();

  const initialFind = useLocation({
    select: (location) => kinSettingsFindIn(location.searchStr),
  });
  const [selectedId, setSelectedId] = useState<KinGuideTopicId>(
    () => kinGuideTopicById(initialFind).id,
  );
  const topics = kinGuideTopicsForRole({
    ownerLevel,
    computer,
    seesClients: ownerLevel || seesClients,
  });
  const topic = topics.find((item) => item.id === selectedId) ?? topics[0]!;

  const leadsResult = useAtomValue(
    kinClient.leads({ environmentId: props.environmentId, input: { orgId: props.orgId } }),
  );
  const chiefAgentId =
    kinReachableMainAgent(Option.getOrNull(AsyncResult.value(leadsResult)))?.agentId ?? null;
  // Only an owner can add a missing Chief; anyone else sees prompts they can actually send.
  const offersPrompts = topic.prompts.length > 0 && (ownerLevel || chiefAgentId !== null);

  const openAction = (target: KinGuideActionTarget) => {
    switch (target) {
      case "settings:company":
        openKinSettings(router.history, "company");
        return;
      case "settings:agents":
        openKinSettings(router.history, "agents");
        return;
      case "settings:rules":
        openKinSettings(router.history, "rules");
        return;
      case "settings:check-ins":
        openKinSettings(router.history, "check-ins");
        return;
      case "settings:connections":
        openKinSettings(router.history, "connections");
        return;
      case "settings:sections":
        openKinSettings(router.history, "sections");
        return;
      case "settings:team":
        openKinSettings(router.history, "team");
        return;
      case "settings:notifications":
        openKinSettings(router.history, "notifications");
        return;
      case "settings:providers":
        void navigate({ to: "/settings/providers" });
        return;
      case "place:tasks":
        void navigate(kinDestinationLink("tasks", props));
        return;
      case "place:money":
        void navigate(kinDestinationLink("money", props));
        return;
      case "place:clients":
        void navigate(kinDestinationLink("clients", props));
        return;
    }
  };

  const askChief = (prompt: string) => {
    if (chiefAgentId === null) {
      toastManager.add({ type: "info", title: m(KIN_GUIDE_COPY.chiefUnavailable) });
      return;
    }
    void openAgentChat(props.environmentId, props.orgId, chiefAgentId, prompt).then((problem) => {
      if (problem !== null) toastManager.add({ type: "error", title: problem });
    });
  };

  return (
    <KinSettingsPage purpose={m(KIN_GUIDE_COPY.subtitle)}>
      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label={m(KIN_GUIDE_COPY.title)}>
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
        <KinOwnerSetupChecklist target={props} inGuides />
      ) : null}

      <KinSettingsSection title={m(topic.title)} description={m(topic.summary)}>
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
                <span>{m(KIN_GUIDE_COPY.askChiefHeading)}</span>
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
              <KinGetHelpPanel target={props} />
            </div>
          ) : null}
        </div>
      </KinSettingsSection>
    </KinSettingsPage>
  );
}
