import { selectAvalonInboxView } from "@t3tools/client-runtime/avalon/avalonInboxModel";
import {
  AVALON_FILE_SEND,
  avalonFileSendChats,
  avalonFileSendMaxBytes,
  avalonFileSendToChat,
  avalonFileSendTooLarge,
  type AvalonFileSendOpened,
} from "@t3tools/client-runtime/avalon/avalonFileSend";
import { AVALON_FILES, avalonFilesRefusal } from "@t3tools/client-runtime/avalon/avalonFiles";
import type { AvalonPinnableChat } from "@t3tools/client-runtime/avalon/avalonPins";
import { runAvalonCommand } from "@t3tools/client-runtime/avalon/avalonRunCommand";
import { avalonDirectory } from "@t3tools/client-runtime/avalon/avalonScreenState";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, AvalonChatId, AvalonFileItem, AvalonOrgId } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useMessages } from "gt-react";
import { useState } from "react";

import { Alert, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Spinner } from "../components/ui/spinner";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useServerConfigs } from "../state/entities";
import { AvalonAvatar } from "./AvalonAvatar";
import { avalonClient } from "./avalonClient";
import { avalonDraftKey, avalonIncomingFilesAtom } from "./avalonDraft";
import { avalonFileDownloadUrl } from "./avalonFileDownload";
import { AvalonLoadFailed } from "./AvalonWorkParts";
import { avalonFiles } from "./useAvalonFiles";
import { useAvalonHostAt } from "./useAvalonHost";
import { useAvalonOpenChat } from "./useAvalonOpenChat";

type OpenedFile = AvalonFileSendOpened & { readonly url: string };

/** What the host says of the file now: its name, type and stored size, before any bytes move. */
async function openFile(
  environmentId: EnvironmentId,
  orgId: AvalonOrgId,
  item: AvalonFileItem,
  failed: string,
) {
  const answer = await runAvalonCommand(appAtomRegistry, avalonFiles.get, {
    environmentId,
    input: { orgId, id: item.id },
  });
  if (answer._tag !== "Success")
    return {
      _tag: "refused" as const,
      message: avalonFilesRefusal(squashAtomCommandFailure(answer), failed),
    };
  const open = answer.value.open;
  if (open === undefined) return { _tag: "refused" as const, message: failed };
  return { _tag: "open" as const, ...open };
}

/** The file's bytes, read with this browser's own session as Download reads them. */
async function fetchFile(
  environmentId: EnvironmentId,
  open: { readonly url: string; readonly name: string; readonly mimeType: string },
  failed: string,
) {
  const link = await avalonFileDownloadUrl(environmentId, open.url);
  const response =
    link === null ? null : await fetch(link, { credentials: "include" }).catch(() => null);
  const blob = response?.ok === true ? await response.blob().catch(() => null) : null;
  if (blob === null) return { _tag: "refused" as const, message: failed };
  return {
    _tag: "read" as const,
    body: new File([blob], open.name, { type: open.mimeType }),
  };
}

/** How many people in the chat can't open the file (`avalon.files.reach`); null when unknown. */
async function cannotOpen(
  environmentId: EnvironmentId,
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
  item: AvalonFileItem,
) {
  const answer = await runAvalonCommand(appAtomRegistry, avalonFiles.reach, {
    environmentId,
    input: { orgId, chatId, ids: [item.id] },
  });
  if (answer._tag !== "Success") return null;
  return answer.value.files.find((one) => one.id === item.id)?.cannotOpen.length ?? null;
}

/**
 * Send to chat: the chats this person can post in; picking one puts a copy of the file in its
 * message box and opens it there. When people in that chat can't open the original it asks once
 * first. Nothing is posted.
 */
export function AvalonFileSendDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  /** The file to send; null when closed. */
  readonly item: AvalonFileItem | null;
  readonly onClose: () => void;
}) {
  const m = useMessages();
  const { environmentId, orgId, item } = props;
  const host = useAvalonHostAt(environmentId);
  const inboxAtom = avalonClient.inbox({ environmentId, input: {} });
  const inboxResult = useAtomValue(inboxAtom);
  // The limit the chat's message box reads, so the two never disagree.
  const maxBytes = avalonFileSendMaxBytes(
    useServerConfigs().get(environmentId)?.environment.capabilities.fileAttachments?.maxUploadBytes,
  );
  const openChat = useAvalonOpenChat();
  const [pending, setPending] = useState<AvalonChatId | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState<{
    readonly chat: AvalonPinnableChat;
    readonly line: string;
    readonly cannotOpen: number | null;
  } | null>(null);

  const inbox = Option.getOrNull(AsyncResult.value(inboxResult))?.value ?? null;
  const chats =
    inbox === null
      ? null
      : avalonFileSendChats({
          orgId,
          inbox: selectAvalonInboxView(inbox),
          directory: avalonDirectory(host),
        });
  const inboxFailed = inbox === null && AsyncResult.isFailure(inboxResult);
  const tooLarge = item === null ? null : avalonFileSendTooLarge(item, maxBytes, m);

  const close = () => {
    setProblem(null);
    setAsking(null);
    props.onClose();
  };

  const pick = async (
    chat: AvalonPinnableChat,
    confirmed: boolean,
    confirmedCannotOpen?: number | null,
  ) => {
    if (item === null || pending !== null) return;
    setPending(chat.chatId);
    setProblem(null);
    const outcome = await avalonFileSendToChat<OpenedFile, File>({
      item,
      chat: chat.title,
      confirmed,
      ...(confirmedCannotOpen === undefined ? {} : { confirmedCannotOpen }),
      maxBytes,
      reach: () => cannotOpen(environmentId, orgId, chat.chatId, item),
      open: () => openFile(environmentId, orgId, item, m(AVALON_FILES.openFailed)),
      fetch: (open) => fetchFile(environmentId, open, m(AVALON_FILES.openFailed)),
      stage: (_open, body) => {
        // The box takes it through its own picker path, which says if it is full.
        appAtomRegistry.set(
          avalonIncomingFilesAtom(avalonDraftKey(environmentId, orgId, chat.chatId)),
          [body],
        );
        return null;
      },
      resolve: m,
    });
    setPending(null);
    if (outcome._tag === "confirm")
      return setAsking({ chat, line: outcome.line, cannotOpen: outcome.cannotOpen });
    if (outcome._tag === "refused") return setProblem(outcome.message);
    close();
    openChat(environmentId, orgId, chat.chatId);
  };

  return (
    <Dialog
      open={item !== null}
      onOpenChange={(next) => {
        if (!next && pending === null) close();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{m(AVALON_FILE_SEND.title)}</DialogTitle>
          <DialogDescription>
            {item?.name} · {m(AVALON_FILE_SEND.detail)}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2 px-6 pb-6">
          {(tooLarge ?? problem) === null ? null : (
            <Alert variant="error">
              <AlertDescription>{tooLarge ?? problem}</AlertDescription>
            </Alert>
          )}
          {tooLarge !== null ? null : asking !== null ? (
            <p className="text-sm text-foreground">{asking.line}</p>
          ) : inboxFailed ? (
            <AvalonLoadFailed
              what={m(AVALON_FILE_SEND.loadFailed)}
              cause={inboxResult}
              onRetry={() => appAtomRegistry.refresh(inboxAtom)}
            />
          ) : chats === null ? (
            <div
              className="flex items-center gap-2 py-4 text-sm text-muted-foreground"
              role="status"
            >
              <Spinner />
              {m(AVALON_FILE_SEND.loadingChats)}
            </div>
          ) : chats.length === 0 ? (
            <p className="py-2 text-sm text-muted-foreground">{m(AVALON_FILE_SEND.noChats)}</p>
          ) : (
            <ul className="flex max-h-72 flex-col gap-0.5 overflow-y-auto">
              {chats.map((chat) => (
                <li key={chat.chatId}>
                  <button
                    type="button"
                    disabled={pending !== null}
                    onClick={() => void pick(chat, false)}
                    className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-start text-sm text-foreground outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset disabled:opacity-50"
                  >
                    <AvalonAvatar avatar={chat.avatar} size="xs" />
                    <span className="min-w-0 flex-1 truncate">{chat.title}</span>
                    {pending === chat.chatId ? <Spinner /> : null}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        {asking === null || tooLarge !== null ? null : (
          <DialogFooter>
            <Button variant="outline" disabled={pending !== null} onClick={() => setAsking(null)}>
              {m(AVALON_FILE_SEND.back)}
            </Button>
            <Button
              disabled={pending !== null}
              onClick={() => void pick(asking.chat, true, asking.cannotOpen)}
            >
              {pending === null ? null : <Spinner />}
              {m(AVALON_FILE_SEND.sendCopy)}
            </Button>
          </DialogFooter>
        )}
      </DialogPopup>
    </Dialog>
  );
}
