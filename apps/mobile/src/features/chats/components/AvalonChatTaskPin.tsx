import { avalonChatInbox, avalonChatTask } from "@t3tools/client-runtime/avalon/avalonChatQuiet";
import {
  avalonTaskPinView,
  avalonTaskPinWords,
} from "@t3tools/client-runtime/avalon/avalonTaskDiscuss";
import type { AvalonPinZones } from "@t3tools/client-runtime/avalon/avalonPins";
import { useAtomValue } from "@effect/atom-react";
import {
  AvalonOrgId,
  type AvalonChatId,
  type AvalonChatTaskRef,
  type AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { StackActions, useNavigation } from "@react-navigation/native";
import { useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { useNowMinuteMs } from "../../../lib/clock";
import { cn } from "../../../lib/cn";
import { avalonClient } from "../state/avalonClient";
import { useAvalonPinZones } from "../state/useAvalonPins";
import { useAvalonTaskDiscussWords } from "./avalonTaskDiscussWords";
import { AvalonWorkStateSymbol } from "./AvalonWorkStateSymbol";
import { avalonLines, useAvalonTextGrows } from "./avalonTextGrows";

/**
 * The task a task chat is about, under the chat's bar, which already names it: where it stands,
 * who holds it, when it is due, its steps and the next one, live. A tap opens the task over the chat, so Back comes back to
 * the same place in it.
 */
export function AvalonChatTaskPin(props: {
  readonly task: AvalonChatTaskRef;
  readonly zones: AvalonPinZones;
  readonly onOpen: () => void;
}) {
  const resolve = useMessages();
  const words = useAvalonTaskDiscussWords();
  const grows = useAvalonTextGrows();
  const now = new Date(useNowMinuteMs());
  const view = avalonTaskPinView(props.task, props.zones, now, resolve);
  const { state, due, steps, holder, next } = avalonTaskPinWords(view, resolve);
  const label = [view.title, state, holder, due, steps, next]
    .filter((part) => part !== null)
    .join(", ");
  const content = (
    <>
      <View className="min-w-0 flex-1">
        <Text
          textRole="footnote"
          numberOfLines={avalonLines(1, grows)}
          ellipsizeMode="tail"
          className="tabular-nums text-foreground-muted"
        >
          <Text textRole="footnote" className="font-t3-medium text-foreground">
            {state}
          </Text>
          {holder === null ? null : `${state === null ? "" : " · "}${holder}`}
          {due === null ? null : (
            <>
              {state === null && holder === null ? null : " · "}
              <Text
                textRole="footnote"
                className={cn(view.late ? "text-danger-foreground" : "text-foreground-muted")}
              >
                {due}
              </Text>
            </>
          )}
          {steps === null ? null : ` · ${steps}`}
        </Text>
        {next === null ? null : (
          <Text
            textRole="footnote"
            numberOfLines={avalonLines(1, grows)}
            ellipsizeMode="tail"
            className="text-foreground-muted"
          >
            {next}
          </Text>
        )}
      </View>
      <SymbolView
        name="chevron.right"
        size={12}
        tintColorClassName="accent-icon-subtle"
        type="monochrome"
      />
    </>
  );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={words.openTask}
      onPress={props.onOpen}
      className="min-h-11 flex-row items-center gap-3 border-b border-border-subtle px-4 py-1.5 active:opacity-70"
    >
      <AvalonWorkStateSymbol state={view.state} late={view.late} size={16} />
      {content}
    </Pressable>
  );
}

/**
 * The pinned task, reading the chat's stream itself (the inbox's copy until the stream says): its
 * changes redraw this strip alone, never the messages under it.
 */
export function AvalonChatTaskPinLive(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
  readonly chatId: AvalonChatId;
  readonly personId: AvalonPersonId | null;
}) {
  const { environmentId, chatId } = props;
  const navigation = useNavigation();
  const orgId = AvalonOrgId.make(props.orgId);
  const streamedTask = useAtomValue(
    avalonChatTask(avalonClient.chat({ environmentId, input: { chatId } })),
  );
  const inboxSlice = useAtomValue(
    avalonChatInbox(avalonClient.inbox({ environmentId, input: {} }), chatId),
  );
  const task = streamedTask ?? inboxSlice.summary?.task ?? null;
  const zones = useAvalonPinZones({ environmentId, orgId }, props.personId, task !== null);
  if (task === null) return null;
  return (
    <AvalonChatTaskPin
      key={task.key}
      task={task}
      zones={zones}
      onOpen={() =>
        navigation.dispatch(
          StackActions.push("AvalonEngineRecord", {
            environmentId: String(environmentId),
            orgId: props.orgId,
            space: task.space,
            record: task.key,
          }),
        )
      }
    />
  );
}
