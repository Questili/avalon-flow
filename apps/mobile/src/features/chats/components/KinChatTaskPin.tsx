import { kinChatInbox, kinChatTask } from "@t3tools/client-runtime/kin/kinChatQuiet";
import { kinTaskPinView, kinTaskPinWords } from "@t3tools/client-runtime/kin/kinTaskDiscuss";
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
import { useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { useNowMinuteMs } from "../../../lib/clock";
import { cn } from "../../../lib/cn";
import { kinClient } from "../state/kinClient";
import { useKinPinZones } from "../state/useKinPins";
import { useKinTaskDiscussWords } from "./kinTaskDiscussWords";
import { KinWorkStateSymbol } from "./KinWorkStateSymbol";
import { kinLines, useKinTextGrows } from "./kinTextGrows";

/**
 * The task a task chat is about, under the chat's bar, which already names it: where it stands,
 * who holds it, when it is due, its steps and the next one, live. A tap opens the task over the chat, so Back comes back to
 * the same place in it.
 */
export function KinChatTaskPin(props: {
  readonly task: KinChatTaskRef;
  readonly zones: KinPinZones;
  readonly onOpen: () => void;
}) {
  const resolve = useMessages();
  const words = useKinTaskDiscussWords();
  const grows = useKinTextGrows();
  const now = new Date(useNowMinuteMs());
  const view = kinTaskPinView(props.task, props.zones, now);
  const { state, due, steps, holder, next } = kinTaskPinWords(view, resolve);
  const label = [view.title, state, holder, due, steps, next]
    .filter((part) => part !== null)
    .join(", ");
  const content = (
    <>
      <View className="min-w-0 flex-1">
        <Text
          textRole="footnote"
          numberOfLines={kinLines(1, grows)}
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
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={words.openTask}
      onPress={props.onOpen}
      className="min-h-11 flex-row items-center gap-3 border-b border-border-subtle px-4 py-1.5 active:opacity-70"
    >
      <KinWorkStateSymbol state={view.state} late={view.late} size={16} />
      {content}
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
  const orgId = KinOrgId.make(props.orgId);
  const streamedTask = useAtomValue(
    kinChatTask(kinClient.chat({ environmentId, input: { chatId } })),
  );
  const inboxSlice = useAtomValue(
    kinChatInbox(kinClient.inbox({ environmentId, input: {} }), chatId),
  );
  const task = streamedTask ?? inboxSlice.summary?.task ?? null;
  const zones = useKinPinZones({ environmentId, orgId }, props.personId, task !== null);
  if (task === null) return null;
  return (
    <KinChatTaskPin
      key={task.key}
      task={task}
      zones={zones}
      onOpen={() =>
        navigation.dispatch(
          StackActions.push("KinEngineRecord", {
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
