import { use, useEffect, type ReactNode } from "react";
import { AccessibilityInfo, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from "react-native-reanimated";

import { AppText as Text } from "../../../components/ui/AppText";
import { cn } from "../../../lib/cn";
import { useReduceMotionEnabled } from "../../../lib/appState";
import { AvalonAvatar } from "./AvalonAvatar";
import { AvalonDocArrival } from "./AvalonDocHandoff";
import { avalonLines, useAvalonTextGrows, useAvalonTextStacks } from "./avalonTextGrows";
import { avalonAgentFaceState, avalonLiveFaces } from "@t3tools/client-runtime/avalon/avalonFaces";
import {
  useAvalonDoneFaces,
  useAvalonLineSlots,
} from "@t3tools/client-runtime/avalon/react/avalonFaceHooks";
import { avalonAgentAvatar } from "@t3tools/client-runtime/avalon/avalonScreenState";
import { formatWorkingTimer } from "@t3tools/client-runtime/avalon/avalonWorkingTimer";
import { useMessages } from "gt-react-native";
import { useVisibleSecondClock } from "../../threads/use-visible-second-clock";
import type { AvalonMessage, AvalonPresence } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import {
  AVALON_PRESENCE_TICK_MS,
  avalonPresenceNeedsClock,
  avalonPresenceTimerStart,
  avalonWorkingLines,
  type AvalonLabelHoldSnapshot,
  type AvalonStopState,
  type AvalonWorkingLine,
} from "@t3tools/client-runtime/avalon/avalonLive";

/**
 * Wall-clock ms, refreshed on 15 s boundaries while `active`, so every reader of one presence
 * changes text on the same tick. Static text in between: nothing repaints.
 */
export function useAvalonPresenceNow(active: boolean): number {
  return useVisibleSecondClock(active, (ms) => ms - (ms % AVALON_PRESENCE_TICK_MS));
}

/**
 * The dots or the face carry motion, never the words. The row keeps its height when empty,
 * so a reply landing never shifts the feed.
 */
export function AvalonPresenceLines(props: {
  readonly environmentId: EnvironmentId;
  readonly presence: ReadonlyArray<AvalonPresence>;
  /** The chat's label hold, shared with the bar's face. */
  readonly held: AvalonLabelHoldSnapshot;
  readonly direct: boolean;
  /** The chat's messages: a finished line hops only once its reply has landed. */
  readonly messages: ReadonlyArray<AvalonMessage>;
  /** The row is on screen: the chat is focused and its end shows. Motion stops otherwise. */
  readonly visible: boolean;
  readonly showName?: boolean;
  readonly agentNames: ReadonlyMap<string, string>;
  /** A Stop asked for from the composer, said on its agent's line until the run ends. */
  readonly stops: ReadonlyMap<string, AvalonStopState>;
  /** Who else is typing, over the working lines or in the room kept for one. */
  readonly typing?: ReactNode;
}) {
  const now = useAvalonPresenceNow(props.visible && props.presence.some(avalonPresenceNeedsClock));
  const arrival = use(AvalonDocArrival);
  const noticing = props.visible ? arrival?.agentId : undefined;
  const done = useAvalonDoneFaces(props.presence, props.messages);
  const rows = avalonWorkingLines(props.presence, now, noStop, props.held);
  const finished = done.filter((agentId) => !rows.some((row) => row.presence.agentId === agentId));
  const lines = [...rows.map((row) => row.presence.agentId), ...finished];
  if (lines.length === 0 && noticing !== undefined) lines.push(noticing);
  const live = avalonLiveFaces({ direct: props.direct, lines }).lines;
  const slots = useAvalonLineSlots(lines);
  // Empty placeholder matches a single working row's height so the composer and feed never jump.
  if (slots.length === 0) {
    return (
      <View className="pt-1.5">
        <View className="min-h-12 justify-center android:min-h-[52px]">{props.typing}</View>
      </View>
    );
  }
  return (
    <View className="gap-1.5 pt-1.5">
      {props.typing}
      {slots.map((agentId) => {
        const row = rows.find((one) => one.presence.agentId === agentId);
        return row === undefined ? (
          // Where the line stood, its face alone takes the reply in, then the row goes.
          <View
            key={agentId}
            accessible={false}
            importantForAccessibility="no-hide-descendants"
            className="min-h-12 flex-row items-center px-5 py-0.5 android:min-h-[52px]"
          >
            <AvalonAvatar
              avatar={avalonAgentAvatar(agentId)}
              size="small"
              face={{
                state: noticing === agentId ? "noticed" : "done",
                live: props.visible && live.has(agentId),
              }}
            />
          </View>
        ) : (
          <AvalonPresenceLine
            key={agentId}
            environmentId={props.environmentId}
            row={row}
            name={props.agentNames.get(agentId) ?? null}
            showName={props.showName === true}
            noticing={noticing === agentId}
            visible={props.visible}
            live={props.visible && live.has(agentId)}
            stop={
              row.presence.wakeupId === null
                ? "idle"
                : (props.stops.get(row.presence.wakeupId) ?? "idle")
            }
          />
        );
      })}
    </View>
  );
}

const noStop = () => false;

function AvalonPresenceLine(props: {
  readonly environmentId: EnvironmentId;
  readonly row: AvalonWorkingLine;
  readonly name: string | null;
  readonly showName: boolean;
  readonly visible: boolean;
  readonly live: boolean;
  readonly noticing: boolean;
  readonly stop: AvalonStopState;
}) {
  const { presence, line } = props.row;
  const showName = props.showName && props.name !== null;
  const announcement = showName ? `${props.name}: ${line.announcement}` : line.announcement;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- announces a change of state to screen readers, not every tick
  useEffect(() => {
    if (props.visible) AccessibilityInfo.announceForAccessibility(announcement);
  }, [announcement, props.visible]);
  const reduceMotion = useReduceMotionEnabled();
  // Motion only while a run is live and on screen; Reduce Motion leaves the row still.
  const animate = props.visible && !reduceMotion;
  const state = avalonAgentFaceState(props.row, false);
  const notice = props.noticing && state !== "failed" && state !== "waiting";

  const { stop } = props;
  const timerStart = avalonPresenceTimerStart(presence);
  // Larger text wraps the name and what it is doing onto more lines rather than cut either.
  const large = useAvalonTextGrows();
  const stacks = useAvalonTextStacks();
  const after = (
    <>
      {timerStart === null ? null : (
        <AvalonWorkingTimer
          visible={props.visible}
          startedAt={timerStart}
          environmentId={props.environmentId}
        />
      )}
      {stop === "idle" ? null : (
        <Text
          textRole="caption"
          className={cn(
            "shrink-0",
            stop === "failed" ? "text-danger-foreground" : "text-foreground-muted",
          )}
        >
          {stop === "failed" ? "Couldn't stop" : "Stopping…"}
        </Text>
      )}
    </>
  );
  return (
    <View className="min-h-12 flex-row items-center gap-2 px-5 py-0.5 android:min-h-[52px]">
      {line.motion === "dots" ? (
        <AvalonPulsingDots animate={animate} />
      ) : (
        <AvalonAvatar
          avatar={avalonAgentAvatar(presence.agentId)}
          size="small"
          face={{ state: notice ? "noticed" : state, live: props.live }}
        />
      )}
      <View
        className={cn(
          "min-w-0 shrink flex-row items-center",
          large ? "flex-wrap gap-x-1.5" : "gap-1.5",
        )}
      >
        {showName ? (
          <>
            <Text
              textRole="footnote"
              className={cn("shrink font-t3-medium text-foreground", !large && "max-w-[140px]")}
              numberOfLines={avalonLines(1, large)}
              ellipsizeMode="tail"
            >
              {props.name}
            </Text>
            <Text textRole="footnote" className="shrink-0 text-foreground-muted">
              ·
            </Text>
          </>
        ) : null}
        <Text
          textRole="footnote"
          className="shrink text-foreground"
          numberOfLines={avalonLines(1, large)}
          ellipsizeMode="tail"
        >
          {line.text}
        </Text>
        {stacks ? after : null}
      </View>
      {stacks ? null : after}
    </View>
  );
}

function AvalonPulsingDots(props: { readonly animate: boolean }) {
  return (
    <View
      className="w-7 flex-row items-center justify-center gap-1"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {[0, 1, 2].map((index) => (
        <AvalonDot key={index} animate={props.animate} delayMs={index * 70} />
      ))}
    </View>
  );
}

function AvalonDot(props: { readonly animate: boolean; readonly delayMs: number }) {
  const { animate, delayMs } = props;
  const opacity = useSharedValue(0.6);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- one short wave as the queue becomes visible
  useEffect(() => {
    opacity.set(0.6);
    if (!animate) return;
    opacity.set(
      withDelay(
        delayMs,
        withSequence(
          withTiming(1, { duration: 120, easing: Easing.inOut(Easing.quad) }),
          withTiming(0.6, { duration: 180, easing: Easing.inOut(Easing.quad) }),
        ),
      ),
    );
    return () => cancelAnimation(opacity);
  }, [animate, delayMs, opacity]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  return <Animated.View className="size-1.5 rounded-full bg-primary" style={style} />;
}

/** T3's working timer by the host's clock, in the presence line's Dynamic Type role. Ticks once a second. */
function AvalonWorkingTimer(props: {
  readonly visible: boolean;
  readonly startedAt: string;
  readonly environmentId: EnvironmentId;
}) {
  const nowMs = useVisibleSecondClock(props.visible);
  const messages = useMessages();
  return (
    <Text
      textRole="footnote"
      className="shrink-0 text-foreground-muted"
      style={{ fontVariant: ["tabular-nums"] }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {formatWorkingTimer(props.startedAt, props.environmentId, nowMs, messages)}
    </Text>
  );
}
