import { useMessages } from "gt-react";
import { AVALON_AGENT_PAGE } from "@t3tools/client-runtime/avalon/avalonAgentPage";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_CLEAR_CHAT_ACTION,
  AVALON_CLEAR_CHAT_FAILED,
  AVALON_CLEAR_CHAT_TITLE,
  avalonClearChatBody,
} from "@t3tools/client-runtime/avalon/avalonClearChat";
import { avalonRetiredWhen } from "@t3tools/client-runtime/avalon/avalonAgentRetire";
import {
  avalonDomainLabel,
  avalonLeadContactAbout,
  AVALON_AGENT_CHAT_PRIVACY,
} from "@t3tools/client-runtime/avalon/avalonLeadPresentation";
import type { AvalonAvatarView } from "@t3tools/client-runtime/avalon/avalonScreenState";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AvalonChatId } from "@t3tools/contracts/avalonChat";
import type { AvalonLeadContact, AvalonLeadProfile } from "@t3tools/contracts/avalonLead";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useRouter } from "@tanstack/react-router";
import { useId, useRef, useState } from "react";

import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../components/ui/alert-dialog";
import { Button } from "../components/ui/button";
import { Label } from "../components/ui/label";
import {
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetPopup,
  SheetTitle,
} from "../components/ui/sheet";
import { Switch } from "../components/ui/switch";
import { useAtomCommand } from "../state/use-atom-command";
import { AvalonAgentDetails } from "./AvalonAgentPage";
import { AvalonAvatar } from "./AvalonAvatar";
import { openAvalonSettings } from "./avalonSettingsAddress";
import { avalonClient } from "./avalonClient";
import { AvalonPinSwitch } from "./AvalonPinSwitch";
import { useAvalonModalCloseGuardHost } from "./AvalonRouteModalGuard";
import { useAvalonWorkingAgents } from "./useAvalonHost";
import { announceAvalonClearKept, useAvalonClearPreview } from "./useAvalonClearPreview";
import { useNowMinuteMs } from "./useAvalonClock";
import { avalonWaiting } from "./avalonWaiting";

function Section(props: { readonly title: string; readonly children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-xs font-medium text-muted-foreground">{props.title}</h3>
      {props.children}
    </section>
  );
}

/** Whose lead the sheet is about: the viewer's own, or someone else's they may message. */
export type AvalonLeadAbout =
  | { readonly kind: "own"; readonly lead: AvalonLeadProfile }
  | { readonly kind: "contact"; readonly contact: AvalonLeadContact };

/**
 * A shared chat keeps its About notice even when the viewer can also manage the agent.
 */
export function AvalonLeadSheet(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly about: AvalonLeadAbout;
  readonly avatar: AvalonAvatarView;
  readonly environmentId: EnvironmentId;
  readonly chatId: AvalonChatId;
  readonly muted: boolean;
  readonly hasPins?: boolean;
  /** The viewer's pin on this chat; null where none is offered, as on the main agent's chat. */
  readonly pinned: boolean | null;
  /** The viewer is the one person in this chat, so it is theirs to clear. */
  readonly ownsChat: boolean;
  /** How many of the viewer's own agents are active: the last one can't be retired. */
  readonly activeAgents: number;
}) {
  const m = useMessages();
  const { about, environmentId } = props;
  const agent = about.kind === "own" ? about.lead : about.contact;
  const manages = useAtomValue(avalonClient.leadUpdate.permissionAtom(environmentId));
  const router = useRouter();
  const nowMs = useNowMinuteMs();
  const retired = about.kind === "own" ? about.lead.retired : undefined;
  const canMute = useAtomValue(avalonClient.mute.permissionAtom(environmentId));
  const working = useAvalonWorkingAgents(environmentId, agent.orgId);
  const mute = useAtomCommand(avalonClient.mute, { reportFailure: false });
  const [muteState, setMuteState] = useState<"idle" | "saving" | "failed">("idle");
  const [muteProblem, setMuteProblem] = useState<string | null>(null);
  const muteId = useId();
  // The host decides again on the call; this only hides what it would refuse.
  const canClear = useAtomValue(avalonClient.clear.permissionAtom(environmentId)) && props.ownsChat;
  const clear = useAtomCommand(avalonClient.clear, { reportFailure: false });
  const [clearState, setClearState] = useState<"idle" | "confirm" | "clearing" | "failed">("idle");
  const [clearProblem, setClearProblem] = useState("");

  const setMuted = async (muted: boolean) => {
    setMuteState("saving");
    const result = await mute({ environmentId, input: { chatId: props.chatId, muted } });
    setMuteProblem(
      AsyncResult.isFailure(result)
        ? avalonFailureText(
            squashAtomCommandFailure(result),
            AVALON_AGENT_PAGE.changeFailed,
            undefined,
            m,
          )
        : null,
    );
    setMuteState(AsyncResult.isFailure(result) ? "failed" : "idle");
  };

  const popup = useRef<HTMLDivElement>(null);
  const guard = useAvalonModalCloseGuardHost(popup, props.onOpenChange);
  const clearPreview = useAvalonClearPreview(environmentId, props.chatId);

  const clearChat = async () => {
    setClearState("clearing");
    const result = await clear({ environmentId, input: { chatId: props.chatId } });
    if (!AsyncResult.isSuccess(result)) {
      setClearProblem(
        avalonFailureText(squashAtomCommandFailure(result), AVALON_CLEAR_CHAT_FAILED, undefined, m),
      );
      return setClearState("failed");
    }
    setClearState("idle");
    void avalonWaiting.clearChat(environmentId, props.chatId);
    // The chat behind the sheet is empty; only files a doc kept need saying.
    announceAvalonClearKept(result.value.keptFiles);
    guard.close();
  };

  // Mute and pin sit beside Pause at the top; clearing the chat is rare, so it goes last.
  const notifications = canMute ? (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={muteId}>Mute notifications</Label>
        <Switch
          id={muteId}
          checked={props.muted}
          disabled={muteState === "saving"}
          onCheckedChange={(checked) => void setMuted(checked)}
        />
      </div>
      {muteState === "failed" ? (
        <p role="alert" className="text-xs text-destructive-foreground">
          {muteProblem}
        </p>
      ) : null}
      {props.pinned === null ? null : (
        <AvalonPinSwitch
          environmentId={environmentId}
          chatId={props.chatId}
          pinned={props.pinned}
        />
      )}
    </div>
  ) : null;
  const clearRow = canClear ? (
    <div className="flex flex-col gap-2">
      <Button
        size="sm"
        variant="outline"
        className="self-start"
        disabled={clearState === "clearing"}
        onClick={() => {
          clearPreview.ask();
          setClearState("confirm");
        }}
      >
        {AVALON_CLEAR_CHAT_ACTION}
      </Button>
      {clearState === "failed" ? (
        <p role="alert" className="text-xs text-destructive-foreground">
          {clearProblem}
        </p>
      ) : null}
    </div>
  ) : null;

  return (
    <Sheet
      open={props.open}
      onOpenChange={(open, details) => {
        if (open || !guard.holds(details)) props.onOpenChange(open);
      }}
    >
      <SheetPopup ref={popup} side="right">
        <SheetHeader>
          <div className="flex items-center gap-3 pe-8">
            <AvalonAvatar avatar={props.avatar} />
            <div className="flex min-w-0 flex-col">
              <SheetTitle>{agent.name}</SheetTitle>
              {about.kind === "own" ? (
                <SheetDescription>
                  {avalonDomainLabel(about.lead.domain)}
                  {retired !== undefined
                    ? ` · ${avalonRetiredWhen(retired.at, nowMs)}`
                    : about.lead.paused !== undefined
                      ? " · Paused"
                      : working.has(about.lead.agentId)
                        ? " · Working now"
                        : ""}
                </SheetDescription>
              ) : null}
            </div>
          </div>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-6 pb-6">
          {manages
            ? guard.provide(
                <AvalonAgentDetails
                  environmentId={environmentId}
                  orgId={agent.orgId}
                  agentId={agent.agentId}
                  activeAgents={props.activeAgents}
                  onClose={guard.close}
                  onOpenSettings={(section, find) =>
                    guard.close(() => openAvalonSettings(router.history, section, { find }))
                  }
                  top={notifications}
                  advanced={clearRow}
                />,
              )
            : null}
          {about.kind === "contact" ? (
            <Section title="About">
              <p className="whitespace-pre-line text-sm text-foreground">
                {avalonLeadContactAbout(about.contact)}
              </p>
              <p className="text-xs text-muted-foreground">{m(AVALON_AGENT_CHAT_PRIVACY)}</p>
            </Section>
          ) : null}
          {manages ? null : notifications}
          {manages ? null : clearRow}
        </div>
      </SheetPopup>
      <AlertDialog
        open={clearState === "confirm"}
        onOpenChange={(open) => {
          if (!open) setClearState((held) => (held === "confirm" ? "idle" : held));
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{AVALON_CLEAR_CHAT_TITLE}</AlertDialogTitle>
            <AlertDialogDescription>
              {avalonClearChatBody(
                about.kind === "own" ? about.lead.name : null,
                clearPreview.kept,
                props.hasPins ? "some" : "none",
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>Cancel</AlertDialogClose>
            <Button variant="destructive" onClick={() => void clearChat()}>
              {AVALON_CLEAR_CHAT_ACTION}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </Sheet>
  );
}
