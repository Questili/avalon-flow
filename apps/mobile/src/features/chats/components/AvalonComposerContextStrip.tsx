import { avalonDocRefLabel } from "@t3tools/client-runtime/avalon/avalonDocs";
import {
  avalonPendingRefAbout,
  avalonPendingRefRemove,
} from "@t3tools/client-runtime/avalon/avalonPendingRef";
import {
  AVALON_WAITING_COPY,
  type AvalonWaitingQueueRow,
} from "@t3tools/client-runtime/avalon/avalonWaiting";
import type { AvalonComposerContext } from "@t3tools/client-runtime/avalon/react/useAvalonComposerState";
import { useGT, useMessages } from "gt-react-native";
import { Pressable, ScrollView, useWindowDimensions, View } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";

import { SymbolView, type AppSymbolName } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Menu } from "./AvalonMenu";
import { AvalonOverlayList } from "./AvalonOverlayList";
import { AVALON_ACTION_ICONS } from "./avalonMenus";
import { cn } from "../../../lib/cn";
import { useScaledTextRole } from "../../settings/appearance/useScaledTextRole";
import { avalonLines, useAvalonTextGrows, useAvalonTextStacks } from "./avalonTextGrows";

/** What the queue offers on each row; edit puts the message back in the box. */
export interface AvalonComposerQueueActions {
  readonly sendNow: (id: string) => Promise<void>;
  readonly remove: (id: string) => Promise<void>;
  readonly edit: (id: string) => Promise<boolean>;
  readonly sendAll: () => Promise<void>;
  /** Moves a message to `to` (0 goes next); null where the order can't change here. */
  readonly move: ((id: string, to: number) => void) | null;
}

/** The reply's first line and its x. */
export const AVALON_STRIP_LEAST = 56;
/** Beside the lines of a reply: its padding, the gap between them and the bar's edge. */
const REPLY_BESIDE_TEXT = 20;

/**
 * Everything attached over the box in one bar: the message being answered, the doc section pointed
 * at, and the messages queued to go after the reply, first to go first. Each has its own way out.
 */
export function AvalonComposerContextStrip(props: {
  readonly context: AvalonComposerContext;
  /** What the box leaves it at large text; null where it stands as tall as it is. */
  readonly room: number | null;
  readonly onClearReply: () => void;
  readonly onClearRef: () => void;
  readonly queue: AvalonComposerQueueActions;
}) {
  const gt = useGT();
  const m = useMessages();
  const grows = useAvalonTextGrows();
  const keyboardUp = useKeyboardState((state) => state.isVisible);
  const footnote = useScaledTextRole("footnote").lineHeight * useWindowDimensions().fontScale;
  const { context, queue, room } = props;
  if (context.empty) return null;
  // The quote is a preview, so it is what gives way: to one line with the keyboard up, then to none.
  const most = keyboardUp || !grows ? 1 : 3;
  const quoteLines =
    room === null
      ? most
      : Math.min(most, Math.max(0, Math.floor((room - REPLY_BESIDE_TEXT) / footnote) - 1));
  const nameLines = avalonLines(1, grows && !keyboardUp);
  const ours = context.queued.filter((row) => row.canAct).length;
  const pendingLabel =
    context.pendingRef === null ? null : avalonDocRefLabel(context.pendingRef.ref);
  const rows = (
    <>
      {context.replyTo === null ? null : (
        <View className="min-h-14 flex-row items-start pl-4">
          <View className="absolute inset-y-0 left-0 w-1 bg-primary" />
          <View
            accessible
            accessibilityLabel={gt`Replying to ${{ author: context.replyTo.author }}: ${{ line: context.replyTo.line }}`}
            className="min-w-0 flex-1 gap-0.5 self-center py-2"
          >
            <Text
              textRole="footnote"
              numberOfLines={nameLines}
              className="font-t3-semibold text-primary-text"
            >
              {context.replyTo.author}
            </Text>
            {quoteLines === 0 ? null : (
              <Text textRole="footnote" numberOfLines={quoteLines} className="text-foreground">
                {context.replyTo.line}
              </Text>
            )}
          </View>
          <StripButton icon="xmark" label={gt`Cancel reply`} round onPress={props.onClearReply} />
        </View>
      )}
      {context.pendingRef === null || pendingLabel === null ? null : (
        <View
          className={cn(
            "min-h-11 flex-row items-center gap-2 pl-2.5",
            context.replyTo !== null && "border-t border-separator",
          )}
        >
          <View className="min-w-0 flex-1 flex-row items-center gap-1.5 self-center rounded-2xl border border-separator bg-grouped-card px-2.5 py-1">
            <SymbolView
              name={context.pendingRef.ref._tag === "space" ? "square.grid.2x2" : "doc.text"}
              size={12}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
            <Text
              textRole="footnote"
              numberOfLines={nameLines}
              className="min-w-0 flex-1 text-foreground"
            >
              {m(avalonPendingRefAbout(pendingLabel))}
            </Text>
          </View>
          <StripButton
            icon="xmark"
            label={m(avalonPendingRefRemove(pendingLabel))}
            onPress={props.onClearRef}
          />
        </View>
      )}
      {context.queued.length === 0 ? null : (
        <View
          accessibilityLabel={AVALON_WAITING_COPY.listLabel}
          className={cn(
            "py-1",
            (context.replyTo !== null || context.pendingRef !== null) &&
              "border-t border-separator",
          )}
        >
          <View className="min-h-8 flex-row flex-wrap items-center justify-between gap-x-2 px-3">
            <Text textRole="caption" className="text-foreground-muted">
              {context.queuedCount}
            </Text>
            {ours < 2 ? null : (
              <Pressable
                accessibilityRole="button"
                hitSlop={8}
                onPress={() => void queue.sendAll()}
                className="min-h-8 justify-center active:opacity-60"
              >
                <Text textRole="caption" className="font-t3-medium text-primary-text">
                  {AVALON_WAITING_COPY.sendAll}
                </Text>
              </Pressable>
            )}
          </View>
          <AvalonOverlayList>
            {context.queued.map((row, index) => (
              <AvalonQueuedRow
                key={row.id}
                row={row}
                index={index}
                total={context.queued.length}
                queue={queue}
              />
            ))}
          </AvalonOverlayList>
        </View>
      )}
    </>
  );
  return (
    <View
      className="mx-1 mb-1 overflow-hidden rounded-2xl border border-separator bg-subtle"
      style={{ borderCurve: "continuous" }}
    >
      {room === null ? (
        rows
      ) : (
        // Whatever else is short of room scrolls under the reply's x, never the x under the bar.
        <ScrollView
          nestedScrollEnabled
          keyboardShouldPersistTaps="handled"
          alwaysBounceVertical={false}
          style={{ flexGrow: 0, maxHeight: Math.max(AVALON_STRIP_LEAST, room) }}
        >
          {rows}
        </ScrollView>
      )}
    </View>
  );
}

function AvalonQueuedRow(props: {
  readonly row: AvalonWaitingQueueRow;
  readonly index: number;
  readonly total: number;
  readonly queue: AvalonComposerQueueActions;
}) {
  const gt = useGT();
  const grows = useAvalonTextGrows();
  const stacks = useAvalonTextStacks();
  const { row, index, queue } = props;
  const actions = [
    ...(queue.move === null || !row.canMoveUp
      ? []
      : [{ id: "up", title: AVALON_WAITING_COPY.moveUp, image: AVALON_ACTION_ICONS.up }]),
    ...(queue.move === null || !row.canMoveDown
      ? []
      : [{ id: "down", title: AVALON_WAITING_COPY.moveDown, image: AVALON_ACTION_ICONS.down }]),
    { id: "now", title: AVALON_WAITING_COPY.sendNow, image: AVALON_ACTION_ICONS.send },
    { id: "edit", title: AVALON_WAITING_COPY.edit, image: AVALON_ACTION_ICONS.edit },
    {
      id: "remove",
      title: AVALON_WAITING_COPY.remove,
      image: AVALON_ACTION_ICONS.remove,
      attributes: { destructive: true },
    },
  ];
  const act = (id: string) => {
    if (id === "up") queue.move?.(row.id, index - 1);
    if (id === "down") queue.move?.(row.id, index + 1);
    if (id === "now") void queue.sendNow(row.id);
    if (id === "edit") void queue.edit(row.id);
    if (id === "remove") void queue.remove(row.id);
  };
  const status = (
    <Text
      textRole="caption"
      className={row.waiting ? "text-foreground-muted" : "text-warning-foreground"}
    >
      {row.status}
    </Text>
  );
  return (
    <View
      accessible={!row.canAct}
      accessibilityLabel={`${AVALON_WAITING_COPY.position(row.position, props.total)}. ${row.line}. ${row.status}`}
      className="min-h-10 flex-row items-center gap-2 pl-3"
    >
      <Text textRole="caption" className="min-w-3 text-foreground-muted tabular-nums">
        {row.position}
      </Text>
      <View className="min-w-0 flex-1">
        {row.replyQuote === undefined ? null : (
          <Text
            textRole="caption"
            numberOfLines={avalonLines(1, grows)}
            className="text-foreground-muted"
          >
            {gt`Replying to ${{ author: row.replyQuote.author }}`}
          </Text>
        )}
        <Text textRole="footnote" numberOfLines={grows ? 3 : 1} className="text-foreground">
          {row.line}
        </Text>
        {row.error === null ? null : (
          <Text textRole="caption" className="text-danger-foreground">
            {row.error}
          </Text>
        )}
        {stacks ? status : null}
      </View>
      {stacks ? null : status}
      {/* Another device or window sends it; this one only shows it. */}
      {!row.canAct ? (
        <View className="w-3" />
      ) : (
        <Menu
          accessible
          accessibilityRole="button"
          accessibilityLabel={gt`Options: ${{ line: row.line }}`}
          actions={actions}
          onPressAction={({ nativeEvent }) => act(nativeEvent.event)}
        >
          <View className="h-10 w-11 items-center justify-center">
            <SymbolView
              name="ellipsis"
              size={14}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
          </View>
        </Menu>
      )}
    </View>
  );
}

function StripButton(props: {
  readonly icon: AppSymbolName;
  readonly label: string;
  /** On a disc of its own, for the one way out of a reply. */
  readonly round?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      hitSlop={8}
      onPress={props.onPress}
      className="h-11 w-11 items-center justify-center active:opacity-60"
    >
      <View
        className={cn(
          "size-7 items-center justify-center rounded-full",
          props.round === true && "bg-subtle-strong",
        )}
      >
        <SymbolView
          name={props.icon}
          size={12}
          tintColorClassName={props.round === true ? "accent-icon" : "accent-icon-muted"}
          type="monochrome"
        />
      </View>
    </Pressable>
  );
}
