import { kinDocRefLabel } from "@t3tools/client-runtime/kin/kinDocs";
import { kinPendingRefAbout, kinPendingRefRemove } from "@t3tools/client-runtime/kin/kinPendingRef";
import { KIN_WAITING_COPY, type KinWaitingQueueRow } from "@t3tools/client-runtime/kin/kinWaiting";
import type { KinComposerContext } from "@t3tools/client-runtime/kin/react/useKinComposerState";
import { useGT, useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

import { SymbolView, type AppSymbolName } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Menu } from "../../../components/ui/Menu";
import { cn } from "../../../lib/cn";

/** What the queue offers on each row; edit puts the message back in the box. */
export interface KinComposerQueueActions {
  readonly sendNow: (id: string) => Promise<void>;
  readonly remove: (id: string) => Promise<void>;
  readonly edit: (id: string) => Promise<boolean>;
  readonly sendAll: () => Promise<void>;
  /** Moves a message to `to` (0 goes next); null where the order can't change here. */
  readonly move: ((id: string, to: number) => void) | null;
}

/**
 * Everything attached over the box in one bar: the message being answered, the doc section pointed
 * at, and the messages queued to go after the reply, first to go first. Each has its own way out.
 */
export function KinComposerContextStrip(props: {
  readonly context: KinComposerContext;
  readonly onClearReply: () => void;
  readonly onClearRef: () => void;
  readonly queue: KinComposerQueueActions;
}) {
  const gt = useGT();
  const m = useMessages();
  const { context, queue } = props;
  if (context.empty) return null;
  const ours = context.queued.filter((row) => row.canAct).length;
  const pendingLabel = context.pendingRef === null ? null : kinDocRefLabel(context.pendingRef.ref);
  return (
    <View
      className="mx-1 mb-1 overflow-hidden rounded-2xl border border-separator bg-subtle"
      style={{ borderCurve: "continuous" }}
    >
      {context.replyTo === null ? null : (
        <View className="min-h-11 flex-row items-center gap-2 pl-3">
          <SymbolView
            name="arrow.uturn.backward"
            size={12}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
          <Text textRole="footnote" numberOfLines={1} className="min-w-0 flex-1">
            <Text className="text-foreground-muted">
              {gt`Replying to ${{ author: context.replyTo.author }}`}
            </Text>
            <Text className="text-foreground">{` ${context.replyTo.line}`}</Text>
          </Text>
          <StripButton icon="xmark" label={gt`Cancel reply`} onPress={props.onClearReply} />
        </View>
      )}
      {context.pendingRef === null || pendingLabel === null ? null : (
        <View
          className={cn(
            "min-h-11 flex-row items-center gap-2 pl-2.5",
            context.replyTo !== null && "border-t border-separator",
          )}
        >
          <View className="min-w-0 flex-1 flex-row items-center gap-1.5 self-center rounded-full border border-separator bg-grouped-card px-2.5 py-1">
            <SymbolView
              name={context.pendingRef.ref._tag === "space" ? "square.grid.2x2" : "doc.text"}
              size={12}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
            <Text textRole="footnote" numberOfLines={1} className="min-w-0 flex-1 text-foreground">
              {m(kinPendingRefAbout(pendingLabel))}
            </Text>
          </View>
          <StripButton
            icon="xmark"
            label={m(kinPendingRefRemove(pendingLabel))}
            onPress={props.onClearRef}
          />
        </View>
      )}
      {context.queued.length === 0 ? null : (
        <View
          accessibilityLabel={KIN_WAITING_COPY.listLabel}
          className={cn(
            "py-1",
            (context.replyTo !== null || context.pendingRef !== null) &&
              "border-t border-separator",
          )}
        >
          <View className="min-h-8 flex-row items-center justify-between gap-2 px-3">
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
                  {KIN_WAITING_COPY.sendAll}
                </Text>
              </Pressable>
            )}
          </View>
          {context.queued.map((row, index) => (
            <KinQueuedRow
              key={row.id}
              row={row}
              index={index}
              total={context.queued.length}
              queue={queue}
            />
          ))}
        </View>
      )}
    </View>
  );
}

function KinQueuedRow(props: {
  readonly row: KinWaitingQueueRow;
  readonly index: number;
  readonly total: number;
  readonly queue: KinComposerQueueActions;
}) {
  const gt = useGT();
  const { row, index, queue } = props;
  const actions = [
    ...(queue.move === null || !row.canMoveUp
      ? []
      : [{ id: "up", title: KIN_WAITING_COPY.moveUp }]),
    ...(queue.move === null || !row.canMoveDown
      ? []
      : [{ id: "down", title: KIN_WAITING_COPY.moveDown }]),
    { id: "now", title: KIN_WAITING_COPY.sendNow },
    { id: "edit", title: KIN_WAITING_COPY.edit },
    { id: "remove", title: KIN_WAITING_COPY.remove, attributes: { destructive: true } },
  ];
  const act = (id: string) => {
    if (id === "up") queue.move?.(row.id, index - 1);
    if (id === "down") queue.move?.(row.id, index + 1);
    if (id === "now") void queue.sendNow(row.id);
    if (id === "edit") void queue.edit(row.id);
    if (id === "remove") void queue.remove(row.id);
  };
  return (
    <View
      accessible={!row.canAct}
      accessibilityLabel={`${KIN_WAITING_COPY.position(row.position, props.total)}. ${row.line}. ${row.status}`}
      className="min-h-10 flex-row items-center gap-2 pl-3"
    >
      <Text textRole="caption" className="w-3 text-foreground-muted tabular-nums">
        {row.position}
      </Text>
      <View className="min-w-0 flex-1">
        <Text textRole="footnote" numberOfLines={1} className="text-foreground">
          {row.line}
        </Text>
        {row.error === null ? null : (
          <Text textRole="caption" className="text-danger-foreground">
            {row.error}
          </Text>
        )}
      </View>
      <Text
        textRole="caption"
        className={row.waiting ? "text-foreground-muted" : "text-warning-foreground"}
      >
        {row.status}
      </Text>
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
      <SymbolView
        name={props.icon}
        size={12}
        tintColorClassName="accent-icon-muted"
        type="monochrome"
      />
    </Pressable>
  );
}
