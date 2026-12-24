import { useAtomValue } from "@effect/atom-react";
import { avalonReachableMainAgent } from "@t3tools/client-runtime/avalon/avalonAskRecord";
import {
  AVALON_ONBOARDING_COPY,
  avalonChiefChatted,
  avalonHasActiveConnection,
  avalonOnboardingDismissKey,
  avalonOwnerSetupChecklist,
  type AvalonSetupStepAction,
} from "@t3tools/client-runtime/avalon/avalonOnboarding";
import { avalonDirectory, avalonMeIn } from "@t3tools/client-runtime/avalon/avalonScreenState";
import { useRouter } from "@tanstack/react-router";
import { AsyncResult, Atom } from "effect/reactivity";
import * as Option from "effect/Option";
import { useMessages } from "gt-react";
import { CheckCircle2Icon, CircleIcon, MessageSquareIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { toastManager } from "../components/ui/toast";
import { cn } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { avalonClient } from "./avalonClient";
import { isDismissedLocally, setDismissedLocally } from "./avalonOnboardingDismissed";
import { openAvalonSettings } from "./avalonSettingsAddress";
import { avalonTeamAddRequestAtom } from "./avalonTeamForm";
import { SPACE_HAIRLINE, SPACE_RAISED } from "./space/surfaces";
import { useAvalonHost, useAvalonInbox } from "./useAvalonHost";
import { useAvalonOpenAgentChat, useAvalonOpenChat } from "./useAvalonOpenChat";
import { useAvalonOwnerLevel } from "./useAvalonOwnerLevel";
import type { AvalonWorkTarget } from "./useAvalonWork";

const noInvitesAtom = Atom.make(AsyncResult.initial());
const noConnectionsAtom = Atom.make(AsyncResult.initial());
const noGithubAtom = Atom.make(AsyncResult.initial());

/**
 * Live Owner Setup Checklist shared between the Home onboarding card and the Guides hub. It waits
 * for every read and leaves out a finished one, so it never flashes up.
 */
export function AvalonOwnerSetupChecklist(props: {
  readonly target: AvalonWorkTarget;
  readonly onDismiss?: () => void;
}) {
  const { target } = props;
  const m = useMessages();
  const router = useRouter();
  const openAgentChat = useAvalonOpenAgentChat();

  const inbox = useAvalonInbox();
  const leadsResult = useAtomValue(
    avalonClient.leads({ environmentId: target.environmentId, input: { orgId: target.orgId } }),
  );
  const leads = Option.getOrNull(AsyncResult.value(leadsResult));
  const chiefAgentId = avalonReachableMainAgent(leads)?.agentId ?? null;

  const profilesResult = useAtomValue(
    avalonClient.profiles({ environmentId: target.environmentId, input: { orgId: target.orgId } }),
  );
  const profiles = Option.getOrNull(AsyncResult.value(profilesResult));

  const canInvite = useAtomValue(avalonClient.inviteCreate.permissionAtom(target.environmentId));
  const invitesResult = useAtomValue(
    canInvite
      ? avalonClient.invites({
          environmentId: target.environmentId,
          input: { orgId: target.orgId },
        })
      : noInvitesAtom,
  );
  const invites = Option.getOrNull(AsyncResult.value(invitesResult));

  const canManageConnections = useAtomValue(
    avalonClient.connectionAdd.permissionAtom(target.environmentId),
  );
  const connectionsResult = useAtomValue(
    canManageConnections
      ? avalonClient.connections({
          environmentId: target.environmentId,
          input: { orgId: target.orgId },
        })
      : noConnectionsAtom,
  );
  const connections = Option.getOrNull(AsyncResult.value(connectionsResult));
  const githubResult = useAtomValue(
    canManageConnections
      ? avalonClient.github({ environmentId: target.environmentId, input: { orgId: target.orgId } })
      : noGithubAtom,
  );

  const inboxChats = inbox.state._tag === "ready" ? inbox.state.inbox.value.chats : [];
  const chiefChatted = avalonChiefChatted(inboxChats, {
    orgId: target.orgId,
    agentId: chiefAgentId,
    me: avalonDirectory(inbox.host).me,
  });
  const teammateInvited =
    (profiles?.profiles.length ?? 0) > 1 || (invites?.invites.length ?? 0) > 0;
  const connectionAdded = avalonHasActiveConnection(
    connections,
    Option.getOrNull(AsyncResult.value(githubResult)),
  );

  const checklist = avalonOwnerSetupChecklist({
    chiefChatted,
    teammateInvited,
    connectionAdded,
  });
  const loading =
    inbox.state._tag === "loading" ||
    AsyncResult.isInitial(leadsResult) ||
    AsyncResult.isInitial(profilesResult) ||
    (canInvite && AsyncResult.isInitial(invitesResult)) ||
    (canManageConnections && AsyncResult.isInitial(connectionsResult)) ||
    // GitHub holds the card back only when its answer alone could finish the list.
    (canManageConnections &&
      AsyncResult.isInitial(githubResult) &&
      !connectionAdded &&
      checklist.completed === checklist.total - 1);
  if (loading || checklist.allDone) return null;

  const handleAction = (action: AvalonSetupStepAction) => {
    switch (action) {
      case "settings:team":
        appAtomRegistry.set(avalonTeamAddRequestAtom, true);
        openAvalonSettings(router.history, "team");
        return;
      case "settings:connections":
        openAvalonSettings(router.history, "connections");
        return;
      case "open:chief": {
        if (chiefAgentId === null) {
          openAvalonSettings(router.history, "agents");
          return;
        }
        void openAgentChat(
          target.environmentId,
          target.orgId,
          chiefAgentId,
          m(AVALON_ONBOARDING_COPY.chiefWalkthroughPrompt),
        ).then((problem) => {
          if (problem !== null) toastManager.add({ type: "error", title: problem });
        });
      }
    }
  };

  return (
    <section
      aria-label={m(AVALON_ONBOARDING_COPY.ownerTitle)}
      data-avalon-setup=""
      className={cn("overflow-hidden rounded-xl", SPACE_RAISED)}
    >
      <div className="flex items-center gap-3 px-4 py-3">
        <h3 className="truncate text-sm font-semibold text-foreground">
          {m(AVALON_ONBOARDING_COPY.ownerTitle)}
        </h3>
        <Badge size="sm" variant="secondary">
          {AVALON_ONBOARDING_COPY.progress(checklist.completed, checklist.total)}
        </Badge>
        {props.onDismiss === undefined ? null : (
          <Button
            size="icon-xs"
            variant="ghost"
            className="ms-auto"
            aria-label={m(AVALON_ONBOARDING_COPY.hideFromHome)}
            onClick={props.onDismiss}
          >
            <XIcon />
          </Button>
        )}
      </div>
      <ul className={cn("divide-y border-t", SPACE_HAIRLINE)}>
        {checklist.steps.map((step) => (
          <li key={step.action} className="flex items-center gap-3 px-4 py-2.5">
            {step.done ? (
              <CheckCircle2Icon aria-hidden className="size-4 shrink-0 text-success" />
            ) : (
              <CircleIcon aria-hidden className="size-4 shrink-0 text-muted-foreground/60" />
            )}
            <div className="min-w-0 flex-1">
              <p
                className={cn(
                  "text-sm font-medium",
                  step.done ? "text-muted-foreground" : "text-foreground",
                )}
              >
                {m(step.title)}
              </p>
              {step.done ? (
                <span className="sr-only">{m(AVALON_ONBOARDING_COPY.stepDoneLabel)}</span>
              ) : (
                <p className="text-xs text-muted-foreground">{m(step.detail)}</p>
              )}
            </div>
            {step.done ? null : (
              <Button size="xs" variant="outline" onClick={() => handleAction(step.action)}>
                {m(step.actionLabel)}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A new teammate's one first step, gone once they have written to the Chief of staff. */
function AvalonTeammateFirstStep(props: {
  readonly target: AvalonWorkTarget;
  readonly onDismiss: () => void;
}) {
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

/**
 * First-run card on Avalon Home: live setup checklist for owners, one first step for teammates.
 * Dismissible per person & company; the checklist is always reopenable inside Guides.
 */
export function AvalonOnboardingCard(props: AvalonWorkTarget) {
  const host = useAvalonHost();
  const ownerLevel = useAvalonOwnerLevel(props.environmentId);
  const viewerPersonId = avalonMeIn(host, props.orgId);
  const dismissKey =
    viewerPersonId === null
      ? null
      : avalonOnboardingDismissKey(props.environmentId, props.orgId, viewerPersonId);
  const [dismissedKeys, setDismissedKeys] = useState<ReadonlySet<string>>(() => new Set());

  if (dismissKey === null) return null;
  if (dismissedKeys.has(dismissKey) || isDismissedLocally(dismissKey)) return null;

  const dismiss = () => {
    setDismissedLocally(dismissKey);
    setDismissedKeys((prev) => new Set(prev).add(dismissKey));
  };

  return ownerLevel ? (
    <AvalonOwnerSetupChecklist target={props} onDismiss={dismiss} />
  ) : (
    <AvalonTeammateFirstStep target={props} onDismiss={dismiss} />
  );
}
