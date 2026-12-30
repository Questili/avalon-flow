import type { AvalonChatId, AvalonMessageId } from "@t3tools/contracts/avalonChat";
import { AvalonPushSubject } from "@t3tools/contracts/avalonPush";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/**
 * Where a tap on an Avalon notification lands, on the phone and on the web alike: the entry it is
 * about, the reader's Tasks, a card's message in its chat, or the chat. `chatId` on a record or
 * on Tasks is the chat under it.
 */
export type AvalonNotificationDestination =
  | {
      readonly _tag: "chat";
      readonly chatId: AvalonChatId;
      readonly messageId: AvalonMessageId | null;
    }
  | {
      readonly _tag: "record";
      readonly chatId: AvalonChatId | null;
      readonly key: string;
      readonly kind: Extract<AvalonPushSubject, { readonly _tag: "record" }>["kind"];
    }
  | { readonly _tag: "tasks"; readonly chatId: AvalonChatId | null };

const decodeSubject = Schema.decodeUnknownOption(AvalonPushSubject);

/**
 * The landing for a notification's chat and subject. A subject this build can't read, or a card
 * outside the chat, lands on the chat; with neither, there is nothing to open here.
 */
export function avalonNotificationDestination(input: {
  readonly chatId: AvalonChatId | undefined;
  readonly subject: unknown;
}): AvalonNotificationDestination | null {
  const chatId = input.chatId ?? null;
  const subject = Option.getOrNull(decodeSubject(input.subject));
  if (subject?._tag === "record")
    return { _tag: "record", chatId, key: subject.key, kind: subject.kind };
  if (subject?._tag === "tasks") return { _tag: "tasks", chatId };
  if (chatId === null) return null;
  return {
    _tag: "chat",
    chatId,
    messageId: subject?._tag === "message" ? subject.messageId : null,
  };
}
