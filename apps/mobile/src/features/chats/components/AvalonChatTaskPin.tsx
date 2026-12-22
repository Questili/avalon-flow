import { avalonChatInbox, avalonChatTask } from "@t3tools/client-runtime/avalon/avalonChatQuiet";
import {
  avalonTaskPinView,
  avalonTaskPinWords,
} from "@t3tools/client-runtime/avalon/avalonTaskDiscuss";
import type { AvalonPinZones } from "@t3tools/client-runtime/avalon/avalonPins";
import { useAtomValue } from "@effect/atom-react";
import {
  AvalonOrgId,
  type EnvironmentId,
  type AvalonChatId,
  type AvalonChatTaskRef,
  type AvalonPersonId,
} from "@t3tools/contracts";
import { StackActions, useNavigation } from "@react-navigation/native";
import { useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { useNowMinuteMs } from "../../../lib/clock";
import { cn } from "../../../lib/cn";
import { avalonClient } from "../state/avalonClient";
import { useAvalonPinZones } from "../state/useAvalonPins";
import { useAvalonTaskPinToggle } from "../state/useAvalonWork";
import { useAvalonTaskDiscussWords } from "./avalonTaskDiscussWords";
import { AvalonTasksUndoToast } from "./AvalonTasksUndoToast";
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
  readonly onToggle?: (() => void) | undefined;
  readonly toggleLabel?: string | undefined;
  readonly toggleDisabled?: boolean | undefined;
}) {
  const resolve = useMessages();
  const words = useAvalonTaskDiscussWords();
  const grows = useAvalonTextGrows();
  const now = new Date(useNowMinuteMs());
  const view = avalonTaskPinView(props.task, props.zones, now);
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
          {holder === null ? null : ` · ${holder}`}
          {due === null ? null : (
            <>
              {" · "}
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
            numberOfLines={1}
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
  if (props.onToggle === undefined) {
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
  return (
    <View className="min-h-11 flex-row items-center border-b border-border-subtle pr-4">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.toggleLabel ?? view.title}
        disabled={props.toggleDisabled}
        onPress={props.onToggle}
        className="h-11 w-11 items-center justify-center pl-1 active:opacity-60"
      >
        <AvalonWorkStateSymbol state={view.state} late={view.late} size={16} />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={words.openTask}
        onPress={props.onOpen}
        className="min-h-11 min-w-0 flex-1 flex-row items-center gap-3 py-1.5 active:opacity-70"
      >
        {content}
      </Pressable>
    </View>
  );
}

function AvalonChatTaskPinLiveRow(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly task: AvalonChatTaskRef;
  readonly zones: AvalonPinZones;
  readonly onOpen: () => void;
}) {
  const pinToggle = useAvalonTaskPinToggle(
    { environmentId: props.environmentId, orgId: props.orgId },
    props.task,
  );
  return (
    <>
      <AvalonChatTaskPin
        task={props.task}
        zones={props.zones}
        onOpen={props.onOpen}
        onToggle={pinToggle.allowed ? pinToggle.toggle : undefined}
        toggleLabel={`${pinToggle.label}: ${props.task.title}`}
        toggleDisabled={pinToggle.busy}
      />
      {pinToggle.notice === null ? null : (
        <AvalonTasksUndoToast
          key={pinToggle.notice.id}
          text={pinToggle.notice.text}
          bottom={null}
          onUndo={pinToggle.notice.undo}
          onDismiss={pinToggle.dismiss}
        />
      )}
    </>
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
    <AvalonChatTaskPinLiveRow
      key={task.key}
      environmentId={environmentId}
      orgId={orgId}
      task={task}
      zones={zones}
      onOpen={() =>
        navigation.dispatch(
          StackActions.push("AvalonWorkItem", {
            environmentId: String(environmentId),
            orgId: props.orgId,
            task: task.key,
          }),
        )
      }
    />
  );
}
