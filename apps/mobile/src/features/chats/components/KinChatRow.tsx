import type { ComponentProps, ReactNode } from "react";
import { Platform, View } from "react-native";
import { useResolveClassNames } from "uniwind";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Menu } from "../../../components/ui/Menu";
import { RowPressable } from "../../../components/ui/RowPressable";
import { cn } from "../../../lib/cn";
import { KIN_RETIRED_LABEL } from "@t3tools/client-runtime/kin/kinAgentRetire";
import {
  KIN_CHATS_DRAFT,
  KIN_CHATS_MUTE,
  KIN_CHATS_PIN,
  KIN_CHATS_UNREAD,
  type KinChatListRow,
} from "@t3tools/client-runtime/kin/kinChatListRows";
import {
  KIN_THREAD_GROUP_COPY,
  type KinThreadStatus,
} from "@t3tools/client-runtime/kin/kinInboxModel";
import { KIN_PAUSED_CHAT } from "@t3tools/client-runtime/kin/kinPausedChat";
import { useMessages } from "gt-react-native";
import { KinAvatar } from "./KinAvatar";
import { KinChatSwipe, type KinChatSwipeAction } from "./KinChatSwipe";
import { KinStatusChip } from "./KinStatusChip";
import { KIN_TASK_MARK_SIZE, KinTaskChatMark } from "./KinWorkStateSymbol";
import { useKinTaskDiscussWords } from "./kinTaskDiscussWords";
import { kinLines, useKinTextGrows } from "./kinTextGrows";

export interface KinChatRowMute {
  readonly muted: boolean;
  readonly onToggle: () => void;
}

// The thread list row's insets (`THREAD_LIST_V2_ROW_CONTENT_CLASS_NAME`).
const ROW_CLASS_NAME = "min-h-16 flex-row items-center gap-3 px-5 py-2.5";

/**
 * One chat, as in any messenger: who, the last line, when, and on the right what wants a look.
 * While the lead works, the last line gives way to "Working…".
 */
export function KinChatRow(props: {
  readonly row: KinChatListRow;
  /** The last message's time as the label speaks it ("5m"); null with no message. */
  readonly time: string | null;
  readonly accessibilityLabel: string;
  /** Unset in static previews. */
  readonly onPress?: () => void;
  /** Who is in the company chat, under its last line. */
  readonly roomLine?: string | null;
  /** Pin or unpin from a long press; unset on the rows that are always on top. */
  readonly pin?: { readonly pinned: boolean; readonly onToggle: () => void };
  /** Mark a read chat unread from the same long press; opening it reads it again. */
  readonly onMarkUnread?: () => void;
  /** Mute or unmute from the same long press; unset where the chat can't be muted. */
  readonly mute?: KinChatRowMute;
  /** Messages this phone keeps to send after the agent's reply: "2 waiting" or "2 held". */
  readonly waiting?: string | null;
  /** The first line of what this person typed here and hasn't sent (`kinChatDraftLine`). */
  readonly draft?: string | null;
  /** Thread waiting status from `kinChatListGroups`; unset outside the grouped inbox. */
  readonly status?: KinThreadStatus;
}) {
  const { row } = props;
  const { view } = row;
  const unread = view.unread > 0;
  const grows = useKinTextGrows();
  const taskWords = useKinTaskDiscussWords();
  const resolve = useMessages();
  const task = row.chat.task ?? null;
  const baseLabel =
    task === null
      ? props.accessibilityLabel
      : `${task.late ? taskWords.lateTaskChat : taskWords.taskChat}, ${props.accessibilityLabel}`;
  const statusLabel =
    row.needsYou || props.status === undefined
      ? null
      : props.status === "stalled"
        ? `${KIN_THREAD_GROUP_COPY.stalled}.`
        : props.status === "covered"
          ? `${KIN_THREAD_GROUP_COPY.covered}.`
          : null;
  const accessibilityLabel = [
    baseLabel,
    row.paused ? `${resolve(KIN_PAUSED_CHAT.label)}.` : null,
    statusLabel,
  ]
    .filter((part) => part !== null)
    .join(" ");
  const content = (
    <>
      {task === null ? (
        <KinAvatar avatar={view.avatar} />
      ) : (
        <KinTaskChatMark state={task.state} late={task.late} size={KIN_TASK_MARK_SIZE.regular} />
      )}
      <View className="min-w-0 flex-1 gap-0.5">
        <View className="flex-row items-baseline gap-2">
          {view.title === null ? (
            <View className="min-w-0 flex-1">
              <View className="h-3.5 w-1/2 rounded bg-subtle-strong" />
            </View>
          ) : (
            <Text
              textRole="body"
              numberOfLines={kinLines(1, grows)}
              className={cn(
                "min-w-0 flex-1",
                row.retired ? "text-foreground-muted" : "text-foreground",
                unread ? "font-t3-bold" : "font-t3-medium",
              )}
            >
              {view.title}
            </Text>
          )}
          {props.pin?.pinned === true ? (
            // T3's thread row marks a pinned row the same way.
            <SymbolView
              name="pin"
              size={11}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
          ) : null}
          {props.time === null ? null : (
            <Text textRole="caption" className="text-foreground-muted">
              {props.time}
            </Text>
          )}
        </View>
        <View className="flex-row items-center gap-2">
          {row.retired ? (
            // A retired agent's chat is kept to read; its last line would look like a live one.
            <Text
              textRole="footnote"
              numberOfLines={kinLines(1, grows)}
              className="min-w-0 flex-1 text-foreground-muted"
            >
              {KIN_RETIRED_LABEL}
            </Text>
          ) : props.waiting != null ? (
            <Text
              textRole="footnote"
              numberOfLines={kinLines(1, grows)}
              className="min-w-0 flex-1 text-foreground-muted"
            >
              {props.waiting}
            </Text>
          ) : props.draft != null ? (
            <Text
              textRole="footnote"
              numberOfLines={kinLines(1, grows)}
              className="min-w-0 flex-1 text-foreground-muted"
            >
              <Text textRole="footnote" className="font-t3-medium text-danger-foreground">
                {`${resolve(KIN_CHATS_DRAFT)}: `}
              </Text>
              {props.draft}
            </Text>
          ) : row.paused ? (
            <Text
              textRole="footnote"
              numberOfLines={kinLines(1, grows)}
              className="min-w-0 flex-1 text-foreground-muted"
            >
              {resolve(KIN_PAUSED_CHAT.label)}
            </Text>
          ) : row.working ? (
            <Text
              textRole="footnote"
              numberOfLines={kinLines(1, grows)}
              className={cn(
                "min-w-0 flex-1 font-t3-medium",
                props.status === "stalled" ? "text-warning-foreground" : "text-primary",
              )}
            >
              Working…
            </Text>
          ) : (
            <Text
              textRole="footnote"
              numberOfLines={2}
              className={cn("min-w-0 flex-1", unread ? "text-foreground" : "text-foreground-muted")}
            >
              {row.author === null ? null : `${row.author}: `}
              {row.preview}
            </Text>
          )}
          {view.muted ? (
            <SymbolView
              name="bell.slash"
              size={13}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
          ) : null}
          {row.needsYou ? (
            <Text textRole="caption" className="font-t3-bold text-warning-foreground">
              Needs you
            </Text>
          ) : props.status === "stalled" ? (
            <KinStatusChip tone="warning" label={KIN_THREAD_GROUP_COPY.stalled} />
          ) : props.status === "covered" ? (
            <View className="flex-row items-center gap-1">
              <View
                accessibilityElementsHidden
                importantForAccessibility="no"
                className="size-1.5 rounded-full bg-foreground-muted"
              />
              <Text textRole="caption" className="text-foreground-muted">
                {KIN_THREAD_GROUP_COPY.covered}
              </Text>
            </View>
          ) : null}
          {row.quietNew ? (
            <View
              accessibilityElementsHidden
              importantForAccessibility="no"
              className="size-2 rounded-full bg-foreground-muted"
            />
          ) : null}
          {unread ? (
            <View className="min-w-5 items-center rounded-full bg-primary px-1.5 py-0.5">
              <Text textRole="caption" className="font-t3-bold text-primary-foreground">
                {view.unread}
              </Text>
            </View>
          ) : null}
        </View>
        {props.roomLine ? (
          <Text
            textRole="caption"
            numberOfLines={kinLines(1, grows)}
            className="text-foreground-muted"
          >
            {props.roomLine}
          </Text>
        ) : null}
      </View>
    </>
  );
  if (props.onPress === undefined) {
    return (
      <View accessible accessibilityLabel={accessibilityLabel} className={ROW_CLASS_NAME}>
        {content}
      </View>
    );
  }
  const { pin, onMarkUnread, mute } = props;
  const unreadLabel = resolve(KIN_CHATS_UNREAD.mark);
  const muteLabel = resolve(mute?.muted === true ? KIN_CHATS_MUTE.unmute : KIN_CHATS_MUTE.mute);
  const actions = [
    ...(pin === undefined
      ? []
      : [
          pin.pinned
            ? { id: "unpin", title: KIN_CHATS_PIN.unpin, image: "pin.slash" as const }
            : { id: "pin", title: KIN_CHATS_PIN.pin, image: "pin" as const },
        ]),
    ...(onMarkUnread === undefined
      ? []
      : [{ id: "unread", title: unreadLabel, image: "envelope.badge" as const }]),
    ...(mute === undefined
      ? []
      : [
          {
            id: "mute",
            title: muteLabel,
            image: mute.muted ? ("bell" as const) : ("bell.slash" as const),
          },
        ]),
  ];
  const act = (id: string) =>
    id === "unread" ? onMarkUnread?.() : id === "mute" ? mute?.onToggle() : pin?.onToggle();
  const swipe: ReadonlyArray<KinChatSwipeAction> = actions.map((action) => ({
    id: action.id,
    label: action.title,
    icon: action.image,
    onPress: () => act(action.id),
  }));
  const pressable = (
    <KinPressableRow
      accessibilityLabel={accessibilityLabel}
      accessibilityHint="Opens the chat"
      onPress={props.onPress}
      actions={actions.map((action) => ({ name: action.id, label: action.title }))}
      onAction={act}
    >
      {content}
    </KinPressableRow>
  );
  if (actions.length === 0) return pressable;
  return (
    // Keyed by chat: the list recycles rows, and an open row must not carry over to another chat.
    <KinChatSwipe key={row.chat.chatId} actions={swipe}>
      <Menu
        actions={actions}
        onPressAction={({ nativeEvent }) => act(nativeEvent.event)}
        shouldOpenOnLongPress
      >
        {pressable}
      </Menu>
    </KinChatSwipe>
  );
}

/**
 * The row's press. `Menu` hands its trigger touch, press and (Android) long-press handlers through
 * this element; each is passed on, or the long press opens nothing or the row stops answering taps
 * after the menu closes.
 */
function KinPressableRow({
  actions,
  onAction,
  children,
  ...pressable
}: Omit<ComponentProps<typeof RowPressable>, "children" | "className"> & {
  readonly accessibilityLabel: string;
  readonly accessibilityHint: string;
  readonly onPress: () => void;
  readonly actions: ReadonlyArray<{ readonly name: string; readonly label: string }>;
  readonly onAction: (name: string) => void;
  readonly children: ReactNode;
}) {
  const ripple = useResolveClassNames("bg-subtle-strong");
  return (
    <RowPressable
      accessibilityRole="button"
      {...pressable}
      {...(actions.length === 0
        ? {}
        : {
            accessibilityActions: [...actions],
            onAccessibilityAction: (event) => onAction(event.nativeEvent.actionName),
          })}
      android_ripple={{ color: ripple.backgroundColor }}
      unstable_pressDelay={Platform.OS === "android" ? 50 : undefined}
      className={ROW_CLASS_NAME}
    >
      {children}
    </RowPressable>
  );
}

/** Six static placeholder rows while the first inbox loads. No shimmer, so nothing repaints. */
export function KinChatRowSkeletons() {
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel="Loading chats">
      {Array.from({ length: 6 }, (_, index) => (
        <View
          key={index}
          importantForAccessibility="no-hide-descendants"
          className={ROW_CLASS_NAME}
        >
          <View className="size-10 rounded-[12px] bg-subtle-strong" />
          <View className="flex-1 gap-2">
            <View
              className="h-3.5 rounded bg-subtle-strong"
              style={{ width: index % 2 ? "45%" : "60%" }}
            />
            <View
              className="h-3 rounded bg-subtle-strong"
              style={{ width: index % 3 ? "80%" : "70%" }}
            />
          </View>
        </View>
      ))}
    </View>
  );
}
