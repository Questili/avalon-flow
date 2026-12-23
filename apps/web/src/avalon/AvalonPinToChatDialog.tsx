import { selectAvalonInboxView } from "@t3tools/client-runtime/avalon/avalonInboxModel";
import {
  AVALON_PINS_COPY,
  avalonPinFailureText,
  avalonPinnableChats,
  type AvalonPinnableChat,
} from "@t3tools/client-runtime/avalon/avalonPins";
import { avalonDirectory } from "@t3tools/client-runtime/avalon/avalonScreenState";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, AvalonChatId, AvalonOrgId, AvalonRecordKey } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";

import { Alert, AlertDescription } from "../components/ui/alert";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Spinner } from "../components/ui/spinner";
import { toastManager } from "../components/ui/toast";
import { AvalonAvatar } from "./AvalonAvatar";
import { avalonClient } from "./avalonClient";
import { useAvalonHostAt } from "./useAvalonHost";
import { useAvalonPinActions } from "./useAvalonPins";

/** Picker of the viewer's writable chats in chat-list order, for pinning a task, project or goal. */
export function AvalonPinToChatDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly recordKey: AvalonRecordKey;
  readonly recordTitle: string;
}) {
  const { environmentId, orgId, recordKey } = props;
  const host = useAvalonHostAt(environmentId);
  const inboxResult = useAtomValue(avalonClient.inbox({ environmentId, input: {} }));
  const actions = useAvalonPinActions({ environmentId, orgId });
  const [pendingChatId, setPendingChatId] = useState<AvalonChatId | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const inbox = Option.getOrNull(AsyncResult.value(inboxResult))?.value ?? null;
  const chats =
    inbox === null
      ? null
      : avalonPinnableChats({
          orgId,
          inbox: selectAvalonInboxView(inbox),
          directory: avalonDirectory(host),
        });

  const pick = async (chat: AvalonPinnableChat) => {
    if (pendingChatId !== null) return;
    setPendingChatId(chat.chatId);
    setProblem(null);
    const outcome = await actions.pin({ chatId: chat.chatId, key: recordKey });
    setPendingChatId(null);
    if (AsyncResult.isFailure(outcome)) {
      setProblem(avalonPinFailureText(squashAtomCommandFailure(outcome), "pin"));
      return;
    }
    props.onOpenChange(false);
    toastManager.add({ type: "success", title: AVALON_PINS_COPY.pinnedTo(chat.title) });
  };

  return (
    <Dialog
      open={props.open}
      onOpenChange={(next) => {
        if (pendingChatId !== null) return;
        if (!next) setProblem(null);
        props.onOpenChange(next);
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{AVALON_PINS_COPY.pinToChat}</DialogTitle>
          <DialogDescription>{props.recordTitle}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2 px-6 pb-6">
          {problem === null ? null : (
            <Alert variant="error">
              <AlertDescription>{problem}</AlertDescription>
            </Alert>
          )}
          {chats === null ? (
            <div
              className="flex items-center gap-2 py-4 text-sm text-muted-foreground"
              role="status"
            >
              <Spinner />
              {AVALON_PINS_COPY.loadingChats}
            </div>
          ) : chats.length === 0 ? (
            <p className="py-2 text-sm text-muted-foreground">{AVALON_PINS_COPY.noChats}</p>
          ) : (
            <ul className="flex max-h-72 flex-col gap-0.5 overflow-y-auto">
              {chats.map((chat) => (
                <li key={chat.chatId}>
                  <button
                    type="button"
                    disabled={pendingChatId !== null}
                    onClick={() => void pick(chat)}
                    className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-start text-sm text-foreground outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset disabled:opacity-50"
                  >
                    <AvalonAvatar avatar={chat.avatar} size="xs" />
                    <span className="min-w-0 flex-1 truncate">{chat.title}</span>
                    {pendingChatId === chat.chatId ? <Spinner /> : null}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogPopup>
    </Dialog>
  );
}
