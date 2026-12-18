import { selectKinInboxView } from "@t3tools/client-runtime/kin/kinInboxModel";
import {
  KIN_FILE_SEND,
  kinFileSendChats,
  kinFileSendMaxBytes,
  kinFileSendToChat,
  kinFileSendTooLarge,
  type KinFileSendOpened,
} from "@t3tools/client-runtime/kin/kinFileSend";
import { KIN_FILES, kinFilesRefusal } from "@t3tools/client-runtime/kin/kinFiles";
import type { KinPinnableChat } from "@t3tools/client-runtime/kin/kinPins";
import { runKinCommand } from "@t3tools/client-runtime/kin/kinRunCommand";
import { kinDirectory } from "@t3tools/client-runtime/kin/kinScreenState";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, KinChatId, KinFileItem, KinOrgId } from "@t3tools/contracts";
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
import { KinAvatar } from "./KinAvatar";
import { kinClient } from "./kinClient";
import { kinDraftKey, kinIncomingFilesAtom } from "./kinDraft";
import { kinFileDownloadUrl } from "./kinFileDownload";
import { KinLoadFailed } from "./KinWorkParts";
import { kinFiles } from "./useKinFiles";
import { useKinHostAt } from "./useKinHost";
import { useKinOpenChat } from "./useKinOpenChat";

type OpenedFile = KinFileSendOpened & { readonly url: string };

/** What the host says of the file now: its name, type and stored size, before any bytes move. */
async function openFile(
  environmentId: EnvironmentId,
  orgId: KinOrgId,
  item: KinFileItem,
  failed: string,
) {
  const answer = await runKinCommand(appAtomRegistry, kinFiles.get, {
    environmentId,
    input: { orgId, id: item.id },
  });
  if (answer._tag !== "Success")
    return {
      _tag: "refused" as const,
      message: kinFilesRefusal(squashAtomCommandFailure(answer), failed),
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
  const link = await kinFileDownloadUrl(environmentId, open.url);
  const response =
    link === null ? null : await fetch(link, { credentials: "include" }).catch(() => null);
  const blob = response?.ok === true ? await response.blob().catch(() => null) : null;
  if (blob === null) return { _tag: "refused" as const, message: failed };
  return {
    _tag: "read" as const,
    body: new File([blob], open.name, { type: open.mimeType }),
  };
}

/** How many people in the chat can't open the file (`kin.files.reach`); null when unknown. */
async function cannotOpen(
  environmentId: EnvironmentId,
  orgId: KinOrgId,
  chatId: KinChatId,
  item: KinFileItem,
) {
  const answer = await runKinCommand(appAtomRegistry, kinFiles.reach, {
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
export function KinFileSendDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  /** The file to send; null when closed. */
  readonly item: KinFileItem | null;
  readonly onClose: () => void;
}) {
  const m = useMessages();
  const { environmentId, orgId, item } = props;
  const host = useKinHostAt(environmentId);
  const inboxAtom = kinClient.inbox({ environmentId, input: {} });
  const inboxResult = useAtomValue(inboxAtom);
  // The limit the chat's message box reads, so the two never disagree.
  const maxBytes = kinFileSendMaxBytes(
    useServerConfigs().get(environmentId)?.environment.capabilities.fileAttachments?.maxUploadBytes,
  );
  const openChat = useKinOpenChat();
  const [pending, setPending] = useState<KinChatId | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState<{
    readonly chat: KinPinnableChat;
    readonly line: string;
    readonly cannotOpen: number | null;
  } | null>(null);

  const inbox = Option.getOrNull(AsyncResult.value(inboxResult))?.value ?? null;
  const chats =
    inbox === null
      ? null
      : kinFileSendChats({
          orgId,
          inbox: selectKinInboxView(inbox),
          directory: kinDirectory(host),
        });
  const inboxFailed = inbox === null && AsyncResult.isFailure(inboxResult);
  const tooLarge = item === null ? null : kinFileSendTooLarge(item, maxBytes, m);

  const close = () => {
    setProblem(null);
    setAsking(null);
    props.onClose();
  };

  const pick = async (
    chat: KinPinnableChat,
    confirmed: boolean,
    confirmedCannotOpen?: number | null,
  ) => {
    if (item === null || pending !== null) return;
    setPending(chat.chatId);
    setProblem(null);
    const outcome = await kinFileSendToChat<OpenedFile, File>({
      item,
      chat: chat.title,
      confirmed,
      ...(confirmedCannotOpen === undefined ? {} : { confirmedCannotOpen }),
      maxBytes,
      reach: () => cannotOpen(environmentId, orgId, chat.chatId, item),
      open: () => openFile(environmentId, orgId, item, m(KIN_FILES.openFailed)),
      fetch: (open) => fetchFile(environmentId, open, m(KIN_FILES.openFailed)),
      stage: (_open, body) => {
        // The box takes it through its own picker path, which says if it is full.
        appAtomRegistry.set(kinIncomingFilesAtom(kinDraftKey(environmentId, orgId, chat.chatId)), [
          body,
        ]);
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
          <DialogTitle>{m(KIN_FILE_SEND.title)}</DialogTitle>
          <DialogDescription>
            {item?.name} · {m(KIN_FILE_SEND.detail)}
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
            <KinLoadFailed
              what={m(KIN_FILE_SEND.loadFailed)}
              cause={inboxResult}
              onRetry={() => appAtomRegistry.refresh(inboxAtom)}
            />
          ) : chats === null ? (
            <div
              className="flex items-center gap-2 py-4 text-sm text-muted-foreground"
              role="status"
            >
              <Spinner />
              {m(KIN_FILE_SEND.loadingChats)}
            </div>
          ) : chats.length === 0 ? (
            <p className="py-2 text-sm text-muted-foreground">{m(KIN_FILE_SEND.noChats)}</p>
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
                    <KinAvatar avatar={chat.avatar} size="xs" />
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
              {m(KIN_FILE_SEND.back)}
            </Button>
            <Button
              disabled={pending !== null}
              onClick={() => void pick(asking.chat, true, asking.cannotOpen)}
            >
              {pending === null ? null : <Spinner />}
              {m(KIN_FILE_SEND.sendCopy)}
            </Button>
          </DialogFooter>
        )}
      </DialogPopup>
    </Dialog>
  );
}
