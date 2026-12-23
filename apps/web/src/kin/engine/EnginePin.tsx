import { KIN_PINS_COPY } from "@t3tools/client-runtime/kin/kinPins";
import { kinDirectory } from "@t3tools/client-runtime/kin/kinScreenState";
import { useMessages } from "gt-react";

import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Spinner } from "../../components/ui/spinner";
import { KinAvatar } from "../KinAvatar";
import { KinLoadFailed } from "../KinWorkParts";
import { useKinHostAt } from "../useKinHost";
import { useKinRecordPins } from "../useKinPins";
import type { KinWorkTarget } from "../useKinWork";

/** The reader's chats, and one press to pin this record at the top of any of them, or take it off. */
export function EnginePinDialog(props: {
  readonly target: KinWorkTarget;
  readonly record: string;
  readonly title: string;
  readonly online: boolean;
  readonly onClose: () => void;
}) {
  const m = useMessages();
  const directory = kinDirectory(useKinHostAt(props.target.environmentId));
  const pins = useKinRecordPins(props.target, props.record, directory);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{m(KIN_PINS_COPY.pinToChat)}</DialogTitle>
          <DialogDescription>
            {props.title} · {m(KIN_PINS_COPY.pinDetail)}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2 px-6 pb-6">
          {pins.problem === null ? null : (
            <Alert variant="error">
              <AlertDescription>{pins.problem}</AlertDescription>
            </Alert>
          )}
          {pins.failed !== null ? (
            <KinLoadFailed
              what={m(KIN_PINS_COPY.loadFailed)}
              cause={pins.failed}
              onRetry={pins.retry}
            />
          ) : pins.chats === null ? (
            <div
              className="flex items-center gap-2 py-4 text-sm text-muted-foreground"
              role="status"
            >
              <Spinner />
              {m(KIN_PINS_COPY.loadingChats)}
            </div>
          ) : pins.chats.length === 0 ? (
            <p className="py-2 text-sm text-muted-foreground">{m(KIN_PINS_COPY.noChats)}</p>
          ) : (
            <ul className="flex max-h-72 flex-col gap-0.5 overflow-y-auto">
              {pins.chats.map((chat) => (
                <li key={chat.chatId} className="flex min-h-10 items-center gap-2.5 px-1 text-sm">
                  <KinAvatar avatar={chat.avatar} size="xs" />
                  <span className="min-w-0 flex-1 truncate text-foreground">{chat.title}</span>
                  <Button
                    size="sm"
                    variant={chat.pinId === null ? "outline" : "ghost"}
                    aria-label={m(
                      chat.pinId === null
                        ? KIN_PINS_COPY.pinIn(chat.title)
                        : KIN_PINS_COPY.unpinFrom(chat.title),
                    )}
                    disabled={!props.online || !pins.may(chat.pinId) || pins.busy !== null}
                    onClick={() => void pins.press(chat)}
                  >
                    {pins.busy === chat.chatId ? <Spinner /> : null}
                    {m(chat.pinId === null ? KIN_PINS_COPY.pin : KIN_PINS_COPY.unpin)}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogPopup>
    </Dialog>
  );
}
