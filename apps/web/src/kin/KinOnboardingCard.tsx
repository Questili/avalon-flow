import { useAtomValue } from "@effect/atom-react";
import { kinAskAgents } from "@t3tools/client-runtime/kin/kinAskRecord";
import { kinLeadAccounts } from "@t3tools/client-runtime/kin/kinLeadPresentation";
import {
  KIN_ONBOARDING_COPY,
  kinOnboardingDismissKey,
  kinOwnerSetupChecklist,
  kinTeammateWelcomeActions,
  type KinSetupStepAction,
} from "@t3tools/client-runtime/kin/kinOnboarding";
import { kinMeIn } from "@t3tools/client-runtime/kin/kinScreenState";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { AsyncResult, Atom } from "effect/reactivity";
import * as Option from "effect/Option";
import { useMessages } from "gt-react";
import {
  BellIcon,
  BookOpenIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleIcon,
  ListChecksIcon,
  MessageSquareIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { toastManager } from "../components/ui/toast";
import { useEnvironmentSettings } from "../hooks/useSettings";
import { cn } from "../lib/utils";
import { serverEnvironment } from "../state/server";
import { isChatOnlySession } from "./kinChatOnlySession";
import { kinClient } from "./kinClient";
import { kinDestinationLink } from "./kinListSwitch";
import { closeKinSettings, openKinSettings } from "./kinSettingsAddress";
import { SPACE_HAIRLINE, SPACE_RAISED } from "./space/surfaces";
import { useKinHost, useKinInbox } from "./useKinHost";
import { useKinCompanyProfile } from "./useKinMoney";
import { useKinOpenAgentChat, useKinOpenChat } from "./useKinOpenChat";
import { useKinOwnerLevel } from "./useKinOwnerLevel";
import type { KinWorkTarget } from "./useKinWork";

const DISMISS_STORAGE_PREFIX = "kin:onboarding-dismissed:";
const noInvitesAtom = Atom.make(AsyncResult.initial());
const noConnectionsAtom = Atom.make(AsyncResult.initial());

function isDismissedLocally(key: string): boolean {
  try {
    return window.localStorage.getItem(`${DISMISS_STORAGE_PREFIX}${key}`) === "1";
  } catch {
    return false;
  }
}

function setDismissedLocally(key: string): void {
  try {
    window.localStorage.setItem(`${DISMISS_STORAGE_PREFIX}${key}`, "1");
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}

function useReachableChiefAgent(target: KinWorkTarget) {
  const leadsResult = useAtomValue(
    kinClient.leads({ environmentId: target.environmentId, input: { orgId: target.orgId } }),
  );
  const leads = Option.getOrNull(AsyncResult.value(leadsResult));
  if (leads?.teamAgentId == null) return null;
  return kinAskAgents(leads).find((agent) => agent.agentId === leads.teamAgentId) ?? null;
}

/**
 * Live Owner Setup Checklist shared between the Home onboarding card and the Guides hub. Home
 * waits for every read and leaves out a finished one, so it never flashes up; Guides always shows it.
 */
export function KinOwnerSetupChecklist(props: {
  readonly target: KinWorkTarget;
  readonly inGuides?: boolean;
  readonly onDismiss?: () => void;
}) {
  const { target, inGuides = false } = props;
  const m = useMessages();
  const router = useRouter();
  const navigate = useNavigate();
  const openAgentChat = useKinOpenAgentChat();
  const [collapsed, setCollapsed] = useState(false);

  const company = useKinCompanyProfile(target, true);
  const settings = useEnvironmentSettings(target.environmentId);
  const providersSnapshot = useAtomValue(
    serverEnvironment.providersValueAtom(target.environmentId),
  );
  const accounts = kinLeadAccounts(providersSnapshot, settings.kinNonClaudeAgents);
  const inbox = useKinInbox();
  const leadsResult = useAtomValue(
    kinClient.leads({ environmentId: target.environmentId, input: { orgId: target.orgId } }),
  );
  const leads = Option.getOrNull(AsyncResult.value(leadsResult));
  const chiefLead =
    leads?.teamAgentId == null
      ? null
      : (leads.leads.find((lead) => lead.agentId === leads.teamAgentId && lead.retired == null) ??
        null);
  const chiefAgentId = chiefLead?.agentId ?? null;
  const chiefChatId = chiefLead?.ownerChatId ?? null;

  const profilesResult = useAtomValue(
    kinClient.profiles({ environmentId: target.environmentId, input: { orgId: target.orgId } }),
  );
  const profiles = Option.getOrNull(AsyncResult.value(profilesResult));

  const canInvite = useAtomValue(kinClient.inviteCreate.permissionAtom(target.environmentId));
  const invitesResult = useAtomValue(
    canInvite
      ? kinClient.invites({ environmentId: target.environmentId, input: { orgId: target.orgId } })
      : noInvitesAtom,
  );
  const invites = Option.getOrNull(AsyncResult.value(invitesResult));

  const canManageConnections = useAtomValue(
    kinClient.connectionAdd.permissionAtom(target.environmentId),
  );
  const connectionsResult = useAtomValue(
    canManageConnections
      ? kinClient.connections({
          environmentId: target.environmentId,
          input: { orgId: target.orgId },
        })
      : noConnectionsAtom,
  );
  const connections = Option.getOrNull(AsyncResult.value(connectionsResult));

  const companyName =
    company.state._tag === "ready"
      ? (company.state.value.tradeName ?? company.state.value.legalName ?? "").trim()
      : "";
  const companyReady =
    company.state._tag === "ready" && companyName !== "" && company.state.value.country !== null;
  const aiSignedIn = accounts.signedIn.size > 0;
  const inboxChats = inbox.state._tag === "ready" ? inbox.state.inbox.value.chats : [];
  const chiefChatted =
    chiefChatId !== null &&
    inboxChats.some(
      (chat) =>
        chat.orgId === target.orgId && chat.chatId === chiefChatId && chat.lastMessageAt !== null,
    );
  const teammateInvited =
    (profiles?.profiles.length ?? 0) > 1 || (invites?.invites.length ?? 0) > 0;
  const connectionAdded = (connections?.connections.length ?? 0) > 0;

  const checklist = kinOwnerSetupChecklist({
    companyReady,
    aiSignedIn,
    aiChecking: accounts.checking,
    chiefChatted,
    teammateInvited,
    connectionAdded,
    hasChief: chiefAgentId !== null,
    canManageProviders: !isChatOnlySession(),
  });
  const loading =
    company.state._tag === "loading" ||
    providersSnapshot === null ||
    inbox.state._tag === "loading" ||
    AsyncResult.isInitial(leadsResult) ||
    AsyncResult.isInitial(profilesResult) ||
    (canInvite && AsyncResult.isInitial(invitesResult)) ||
    (canManageConnections && AsyncResult.isInitial(connectionsResult));
  if (!inGuides && (loading || checklist.allDone)) return null;

  const handleAction = (action: KinSetupStepAction) => {
    switch (action) {
      case "settings:company":
        openKinSettings(router.history, "company");
        return;
      case "settings:providers":
        if (inGuides) closeKinSettings(router.history);
        void navigate({ to: "/settings/providers" });
        return;
      case "settings:team":
        openKinSettings(router.history, "team");
        return;
      case "settings:connections":
        openKinSettings(router.history, "connections");
        return;
      case "open:chief": {
        if (chiefAgentId === null) {
          openKinSettings(router.history, "agents");
          return;
        }
        if (inGuides) closeKinSettings(router.history);
        void openAgentChat(
          target.environmentId,
          target.orgId,
          chiefAgentId,
          chiefChatted ? undefined : m(KIN_ONBOARDING_COPY.chiefWalkthroughPrompt),
        ).then((problem) => {
          if (problem !== null) toastManager.add({ type: "error", title: problem });
        });
      }
    }
  };

  return (
    <section
      aria-label={m(KIN_ONBOARDING_COPY.ownerTitle)}
      className={cn("overflow-hidden rounded-xl", SPACE_RAISED)}
    >
      <div className="flex items-center gap-3 px-4 py-3">
        <button
          type="button"
          onClick={() => setCollapsed((prev) => !prev)}
          aria-expanded={!collapsed}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-sm text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          {collapsed ? (
            <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronDownIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h3 className="truncate text-sm font-semibold text-foreground">
                {m(KIN_ONBOARDING_COPY.ownerTitle)}
              </h3>
              <Badge size="sm" variant={checklist.allDone ? "success" : "secondary"}>
                {KIN_ONBOARDING_COPY.progress(checklist.completed, checklist.total)}
              </Badge>
            </div>
            {collapsed ? null : (
              <p className="mt-0.5 text-xs text-muted-foreground">
                {m(
                  checklist.allDone
                    ? KIN_ONBOARDING_COPY.ownerAllDone
                    : KIN_ONBOARDING_COPY.ownerSubtitle,
                )}
              </p>
            )}
          </div>
        </button>
        {!inGuides ? (
          <div className="flex shrink-0 items-center gap-1">
            <Button
              size="xs"
              variant="ghost"
              onClick={() => openKinSettings(router.history, "guides")}
            >
              <BookOpenIcon />
              {m(KIN_ONBOARDING_COPY.openGuides)}
            </Button>
            {props.onDismiss !== undefined ? (
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={m(KIN_ONBOARDING_COPY.hideFromHome)}
                onClick={props.onDismiss}
              >
                <XIcon />
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      {collapsed ? null : (
        <ul className={cn("divide-y border-t", SPACE_HAIRLINE)}>
          {checklist.steps.map((step) => (
            <li key={step.id} className="flex items-center gap-3 px-4 py-2.5">
              {step.done ? (
                <CheckCircle2Icon aria-hidden className="size-4 shrink-0 text-success" />
              ) : (
                <CircleIcon aria-hidden className="size-4 shrink-0 text-muted-foreground/60" />
              )}
              <div className="min-w-0 flex-1">
                <p
                  className={cn(
                    "text-sm font-medium",
                    step.done ? "text-muted-foreground line-through" : "text-foreground",
                  )}
                >
                  {m(step.title)}
                </p>
                <p className="text-xs text-muted-foreground">{m(step.detail)}</p>
                {step.note === undefined ? null : (
                  <p className="mt-0.5 text-xs text-warning-foreground">{m(step.note)}</p>
                )}
              </div>
              {step.done ? (
                <div className="flex shrink-0 items-center gap-2">
                  <span className="text-xs font-medium text-muted-foreground">
                    {m(KIN_ONBOARDING_COPY.stepDoneLabel)}
                  </span>
                  {step.resumable && step.resumeLabel !== undefined ? (
                    <Button size="xs" variant="ghost" onClick={() => handleAction(step.action)}>
                      {m(step.resumeLabel)}
                    </Button>
                  ) : null}
                </div>
              ) : (
                <Button size="xs" variant="outline" onClick={() => handleAction(step.action)}>
                  {m(step.actionLabel)}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Compact role-aware welcome card for non-owner teammates on Home. */
function KinTeammateWelcomeCard(props: {
  readonly target: KinWorkTarget;
  readonly onDismiss: () => void;
}) {
  const { target } = props;
  const m = useMessages();
  const router = useRouter();
  const navigate = useNavigate();
  const openChat = useKinOpenChat();
  const openAgentChat = useKinOpenAgentChat();
  const chiefAgent = useReachableChiefAgent(target);
  const canReadWork = useAtomValue(kinClient.workRead.permissionAtom(target.environmentId));
  const actions = kinTeammateWelcomeActions({
    hasTasks: canReadWork,
    hasChief: chiefAgent !== null,
  });

  const runAction = (id: "chief" | "tasks" | "notifications") => {
    if (id === "notifications") {
      openKinSettings(router.history, "notifications");
      return;
    }
    if (id === "tasks") {
      void navigate(kinDestinationLink("tasks", target));
      return;
    }
    if (chiefAgent === null) return;
    if (chiefAgent.chatId !== null) {
      openChat(
        target.environmentId,
        target.orgId,
        chiefAgent.chatId,
        m(KIN_ONBOARDING_COPY.chiefStarterPrompt),
      );
      return;
    }
    void openAgentChat(
      target.environmentId,
      target.orgId,
      chiefAgent.agentId,
      m(KIN_ONBOARDING_COPY.chiefStarterPrompt),
    ).then((problem) => {
      if (problem !== null) toastManager.add({ type: "error", title: problem });
    });
  };

  return (
    <section
      aria-label={m(KIN_ONBOARDING_COPY.teammateTitle)}
      className={cn("overflow-hidden rounded-xl", SPACE_RAISED)}
    >
      <div className="flex items-start justify-between gap-3 px-4 pt-3.5 pb-2.5">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-foreground">
            {m(KIN_ONBOARDING_COPY.teammateTitle)}
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {m(KIN_ONBOARDING_COPY.teammateSubtitle)}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            size="xs"
            variant="ghost"
            onClick={() => openKinSettings(router.history, "guides")}
          >
            <BookOpenIcon />
            {m(KIN_ONBOARDING_COPY.openGuides)}
          </Button>
          <Button size="xs" variant="ghost" onClick={props.onDismiss}>
            {m(KIN_ONBOARDING_COPY.teammateDismiss)}
          </Button>
        </div>
      </div>
      <div
        className={cn(
          "grid gap-2 border-t p-3",
          actions.length === 1
            ? "sm:grid-cols-1"
            : actions.length === 2
              ? "sm:grid-cols-2"
              : "sm:grid-cols-3",
          SPACE_HAIRLINE,
        )}
      >
        {actions.map((action) => {
          const Icon =
            action.id === "chief"
              ? MessageSquareIcon
              : action.id === "tasks"
                ? ListChecksIcon
                : BellIcon;
          return (
            <button
              key={action.id}
              type="button"
              onClick={() => runAction(action.id)}
              className="flex flex-col items-start gap-1 rounded-lg border border-border/70 bg-background/60 p-3 text-start transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            >
              <Icon aria-hidden className="size-4 text-muted-foreground" />
              <span className="text-xs font-semibold text-foreground">{m(action.title)}</span>
              <span className="text-xs text-muted-foreground">{m(action.detail)}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

/**
 * First-run card on Kin Home: live setup checklist for owners, compact welcome for teammates.
 * Dismissible per person & company; always reopenable inside Guides.
 */
export function KinOnboardingCard(props: KinWorkTarget) {
  const host = useKinHost();
  const ownerLevel = useKinOwnerLevel(props.environmentId);
  const viewerPersonId = kinMeIn(host, props.orgId);
  const dismissKey =
    viewerPersonId === null
      ? null
      : kinOnboardingDismissKey(props.environmentId, props.orgId, viewerPersonId);
  const [dismissedKeys, setDismissedKeys] = useState<ReadonlySet<string>>(() => new Set());

  if (dismissKey === null) return null;
  if (dismissedKeys.has(dismissKey) || isDismissedLocally(dismissKey)) return null;

  const dismiss = () => {
    setDismissedLocally(dismissKey);
    setDismissedKeys((prev) => new Set(prev).add(dismissKey));
  };

  return ownerLevel ? (
    <KinOwnerSetupChecklist target={props} onDismiss={dismiss} />
  ) : (
    <KinTeammateWelcomeCard target={props} onDismiss={dismiss} />
  );
}
