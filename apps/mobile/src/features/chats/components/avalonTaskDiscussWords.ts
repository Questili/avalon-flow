import { AVALON_TASK_DISCUSS_COPY } from "@t3tools/client-runtime/avalon/avalonTaskDiscuss";
import { part, plural, useGT, useMessages } from "gt-react-native";

/** What a record's own chat is called where it is listed, pinned or searched. */
export function useAvalonTaskDiscussWords() {
  const gt = useGT();
  const m = useMessages();
  return {
    dropped: m(AVALON_TASK_DISCUSS_COPY.dropped),
    taskChats: gt`Task chats`,
    taskChat: gt`Task chat`,
    lateTaskChat: gt`Late task chat`,
    openTask: gt`Opens the task`,
    lostDraft: gt`You can no longer see that chat. What you were writing is copied.`,
    unread: (count: number) =>
      gt`${plural(
        { count },
        {
          one: part`${{ count }} unread message`,
          other: part`${{ count }} unread messages`,
        },
      )}`,
  };
}
