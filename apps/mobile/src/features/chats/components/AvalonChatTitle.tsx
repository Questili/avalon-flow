import type { AvalonRecordState } from "@t3tools/contracts/avalonWork";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import {
  avalonSentences,
  type AvalonAvatarView,
} from "@t3tools/client-runtime/avalon/avalonScreenState";
import type { AvalonFace } from "./AvalonAgentFace";
import { AvalonAvatar } from "./AvalonAvatar";
import { AVALON_TASK_MARK_SIZE, AvalonTaskChatMark } from "./AvalonWorkStateSymbol";

/**
 * The chat's title in the bar: who the chat is with, and open tasks on a second line. With
 * `onPress` the avatar and name open the chat's details; without, it reads as a heading.
 */
export function AvalonChatTitle(props: {
  readonly title: string;
  readonly avatar: AvalonAvatarView;
  /** A direct chat's agent, alive while its chat is open. */
  readonly face?: AvalonFace | undefined;
  /** A task's chat shows where its task stands in place of the avatar. */
  readonly task?: { readonly state: AvalonRecordState; readonly late: boolean } | null;
  /** Open tasks, such as "Working on 2 tasks"; null hides the second line. */
  readonly detail: string | null;
  readonly maxWidth?: number;
  /** The viewer muted this chat: the bell beside the name, as on its row in the list. */
  readonly muted?: boolean;
  readonly onPress?: () => void;
  readonly accessibilityHint?: string;
}) {
  const label = avalonSentences([props.title, props.muted === true ? "Muted" : null, props.detail]);
  const title = (
    <View
      accessible={props.onPress === undefined}
      accessibilityRole="header"
      accessibilityLabel={label}
      className="flex-row items-center gap-2"
      style={{ maxWidth: props.maxWidth }}
    >
      {props.task == null ? (
        <AvalonAvatar avatar={props.avatar} size="bar" face={props.face} />
      ) : (
        <AvalonTaskChatMark
          state={props.task.state}
          late={props.task.late}
          size={AVALON_TASK_MARK_SIZE.bar}
        />
      )}
      <View className="shrink">
        <Text
          textRole="title"
          maxFontSizeMultiplier={1.5}
          numberOfLines={1}
          className="font-t3-bold text-foreground"
        >
          {props.title}
        </Text>
        {props.detail === null ? null : (
          <Text
            textRole="micro"
            maxFontSizeMultiplier={1.5}
            numberOfLines={1}
            className="text-foreground-muted"
          >
            {props.detail}
          </Text>
        )}
      </View>
      {props.muted === true ? (
        <SymbolView
          name="bell.slash"
          size={13}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      ) : null}
    </View>
  );
  if (props.onPress === undefined) return title;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={props.accessibilityHint}
      hitSlop={8}
      onPress={props.onPress}
      className="min-h-11 justify-center active:opacity-60"
    >
      {title}
    </Pressable>
  );
}
