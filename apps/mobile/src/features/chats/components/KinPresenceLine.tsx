import { use, useEffect } from "react";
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
import { KinAvatar } from "./KinAvatar";
import { KinDocArrival } from "./KinDocHandoff";
import { kinLines, useKinTextGrows } from "./kinTextGrows";
import { kinAgentFaceState, kinLiveFaces } from "@t3tools/client-runtime/kin/kinFaces";
import { useKinDoneFaces, useKinLineSlots } from "@t3tools/client-runtime/kin/react/kinFaceHooks";
import { kinAgentAvatar } from "@t3tools/client-runtime/kin/kinScreenState";
import { formatWorkingTimer } from "@t3tools/client-runtime/kin/kinWorkingTimer";
import { useMessages } from "gt-react-native";
import { useVisibleSecondClock } from "../../threads/use-visible-second-clock";
import type { EnvironmentId, KinMessage, KinPresence } from "@t3tools/contracts";

import {
  KIN_PRESENCE_TICK_MS,
  kinPresenceNeedsClock,
  kinPresenceTimerStart,
  kinWorkingLines,
  type KinLabelHoldSnapshot,
  type KinStopState,
  type KinWorkingLine,
} from "@t3tools/client-runtime/kin/kinLive";

/**
 * Wall-clock ms, refreshed on 15 s boundaries while `active`, so every reader of one presence
 * changes text on the same tick. Static text in between: nothing repaints.
 */
export function useKinPresenceNow(active: boolean): number {
  return useVisibleSecondClock(active, (ms) => ms - (ms % KIN_PRESENCE_TICK_MS));
}

/**
 * The dots or the face carry motion, never the words. The row keeps its height when empty,
 * so a reply landing never shifts the feed.
 */
export function KinPresenceLines(props: {
  readonly environmentId: EnvironmentId;
  readonly presence: ReadonlyArray<KinPresence>;
  /** The chat's label hold, shared with the bar's face. */
  readonly held: KinLabelHoldSnapshot;
  readonly direct: boolean;
  /** The chat's messages: a finished line hops only once its reply has landed. */
  readonly messages: ReadonlyArray<KinMessage>;
  /** The row is on screen: the chat is focused and its end shows. Motion stops otherwise. */
  readonly visible: boolean;
  readonly showName?: boolean;
  readonly agentNames: ReadonlyMap<string, string>;
  /** A Stop asked for from the composer, said on its agent's line until the run ends. */
  readonly stops: ReadonlyMap<string, KinStopState>;
}) {
  const now = useKinPresenceNow(props.visible && props.presence.some(kinPresenceNeedsClock));
  const arrival = use(KinDocArrival);
  const noticing = props.visible ? arrival?.agentId : undefined;
  const done = useKinDoneFaces(props.presence, props.messages);
  const rows = kinWorkingLines(props.presence, now, noStop, props.held);
  const finished = done.filter((agentId) => !rows.some((row) => row.presence.agentId === agentId));
  const lines = [...rows.map((row) => row.presence.agentId), ...finished];
  if (lines.length === 0 && noticing !== undefined) lines.push(noticing);
  const live = kinLiveFaces({ direct: props.direct, lines }).lines;
  const slots = useKinLineSlots(lines);
  // Empty placeholder matches a single working row's height so the composer and feed never jump.
  if (slots.length === 0) {
    return (
      <View className="pt-1.5">
        <View className="h-12 android:h-[52px]" />
      </View>
    );
  }
  return (
    <View className="gap-1.5 pt-1.5">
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
            <KinAvatar
              avatar={kinAgentAvatar(agentId)}
              size="small"
              face={{
                state: noticing === agentId ? "noticed" : "done",
                live: props.visible && live.has(agentId),
              }}
            />
          </View>
        ) : (
          <KinPresenceLine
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

function KinPresenceLine(props: {
  readonly environmentId: EnvironmentId;
  readonly row: KinWorkingLine;
  readonly name: string | null;
  readonly showName: boolean;
  readonly visible: boolean;
  readonly live: boolean;
  readonly noticing: boolean;
  readonly stop: KinStopState;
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
  const state = kinAgentFaceState(props.row, false);
  const notice = props.noticing && state !== "failed" && state !== "waiting";

  const { stop } = props;
  const timerStart = kinPresenceTimerStart(presence);
  // Larger text wraps the name and what it is doing onto more lines rather than cut either.
  const large = useKinTextGrows();
  return (
    <View className="min-h-12 flex-row items-center gap-2 px-5 py-0.5 android:min-h-[52px]">
      {line.motion === "dots" ? (
        <KinPulsingDots animate={animate} />
      ) : (
        <KinAvatar
          avatar={kinAgentAvatar(presence.agentId)}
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
              numberOfLines={kinLines(1, large)}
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
          numberOfLines={kinLines(1, large)}
          ellipsizeMode="tail"
        >
          {line.text}
        </Text>
      </View>
      {timerStart === null ? null : (
        <KinWorkingTimer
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
    </View>
  );
}

function KinPulsingDots(props: { readonly animate: boolean }) {
  return (
    <View
      className="w-7 flex-row items-center justify-center gap-1"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {[0, 1, 2].map((index) => (
        <KinDot key={index} animate={props.animate} delayMs={index * 70} />
      ))}
    </View>
  );
}

function KinDot(props: { readonly animate: boolean; readonly delayMs: number }) {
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
function KinWorkingTimer(props: {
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
