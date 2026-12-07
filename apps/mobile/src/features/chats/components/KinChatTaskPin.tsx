import { kinChatTaskView } from "@t3tools/client-runtime/kin/kinTaskDiscuss";
import type { KinPinZones } from "@t3tools/client-runtime/kin/kinPins";
import { useAtomValue } from "@effect/atom-react";
import {
  KinOrgId,
  type EnvironmentId,
  type KinChatId,
  type KinChatTaskRef,
  type KinPersonId,
} from "@t3tools/contracts";
import { StackActions, useNavigation } from "@react-navigation/native";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { Pressable, useWindowDimensions, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { useNowMinuteMs } from "../../../lib/clock";
import { cn } from "../../../lib/cn";
import { kinClient } from "../state/kinClient";
import { kinChatStreamTask } from "../state/kinChatTaskApart";
import { useKinPinZones } from "../state/useKinPins";
import { kinTaskDiscussWords } from "./kinTaskDiscussWords";

// As the pinned strip: from here the strip keeps to one line, so it never crowds the messages.
const LARGE_TEXT_SCALE = 1.5;

/**
 * The task a task chat is about, under the chat's bar: its title and where it stands, live. A tap
 * opens the task over the chat, so Back comes back to the same place in it.
 */
export function KinChatTaskPin(props: {
  readonly task: KinChatTaskRef;
  readonly zones: KinPinZones;
  readonly onOpen: () => void;
}) {
  const words = kinTaskDiscussWords(useGT());
  const now = new Date(useNowMinuteMs());
  const large = useWindowDimensions().fontScale >= LARGE_TEXT_SCALE;
  const view = kinChatTaskView(props.task, now, props.zones);
  const late = view.tone === "late";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[view.title, view.line].filter((part) => part !== null).join(", ")}
      accessibilityHint={words.openTask}
      onPress={props.onOpen}
      className="min-h-11 flex-row items-center gap-3 border-b border-border-subtle px-4 py-1.5 active:opacity-70"
    >
      <SymbolView
        name={props.task.state === "done" ? "checkmark.circle.fill" : "checkmark.circle"}
        size={16}
        tintColorClassName={late ? "accent-danger-foreground" : "accent-icon-muted"}
        type="monochrome"
      />
      <View className="min-w-0 flex-1">
        <Text
          textRole="footnote"
          numberOfLines={1}
          ellipsizeMode="tail"
          className={cn(
            "font-t3-medium",
            view.tone === "muted" ? "text-foreground-muted" : "text-foreground",
          )}
        >
          {view.title}
        </Text>
        {large || view.line === null ? null : (
          <Text
            textRole="caption"
            numberOfLines={1}
            ellipsizeMode="tail"
            className={cn(
              "tabular-nums",
              late ? "text-danger-foreground" : "text-foreground-muted",
            )}
          >
            {view.line}
          </Text>
        )}
      </View>
      <SymbolView
        name="chevron.right"
        size={12}
        tintColorClassName="accent-icon-subtle"
        type="monochrome"
      />
    </Pressable>
  );
}

/**
 * The pinned task, reading the chat's stream itself (the inbox's copy until the stream says): its
 * changes redraw this strip alone, never the messages under it.
 */
export function KinChatTaskPinLive(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
  readonly chatId: KinChatId;
  readonly personId: KinPersonId | null;
}) {
  const { environmentId, chatId } = props;
  const navigation = useNavigation();
  const streamed = useAtomValue(kinClient.chat({ environmentId, input: { chatId } }));
  const inbox = useAtomValue(kinClient.inbox({ environmentId, input: {} }));
  const listed = AsyncResult.isSuccess(inbox)
    ? inbox.value.value.chats.find((chat) => chat.chatId === chatId)?.task
    : undefined;
  const task = kinChatStreamTask(streamed) ?? listed ?? null;
  const zones = useKinPinZones(
    { environmentId, orgId: KinOrgId.make(props.orgId) },
    props.personId,
    task !== null,
  );
  if (task === null) return null;
  return (
    <KinChatTaskPin
      task={task}
      zones={zones}
      onOpen={() =>
        navigation.dispatch(
          StackActions.push("KinWorkItem", {
            environmentId: String(environmentId),
            orgId: props.orgId,
            task: task.key,
          }),
        )
      }
    />
  );
}
