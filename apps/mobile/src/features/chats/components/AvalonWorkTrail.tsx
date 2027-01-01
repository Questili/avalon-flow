import { AVALON_CHAT_COPY } from "@t3tools/client-runtime/avalon/avalonChatFeed";
import { AVALON_WORKING_COPY } from "@t3tools/client-runtime/avalon/avalonChatWorking";
import { avalonAgentAvatar } from "@t3tools/client-runtime/avalon/avalonScreenState";
import { formatWorkingTimer } from "@t3tools/client-runtime/avalon/avalonWorkingTimer";
import type {
  AvalonWorkTrail as AvalonWorkTrailView,
  AvalonWorkTrailStep,
} from "@t3tools/client-runtime/avalon/react/useAvalonChatWorkTrail";
import type { AvalonPresence } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { cn } from "../../../lib/cn";
import { useVisibleSecondClock } from "../../threads/use-visible-second-clock";
import { AvalonAvatar } from "./AvalonAvatar";
import { AvalonOverlayList } from "./AvalonOverlayList";
import { avalonLines, useAvalonTextGrows, useAvalonTextStacks } from "./avalonTextGrows";

/**
 * What is working for this chat, over the composer: one line in plain "-ing" words with one timer,
 * opening in place to every step (its agents, hand-offs and workers), each agent with its own Stop.
 */
export function AvalonWorkTrail(props: {
  readonly environmentId: EnvironmentId;
  readonly trail: AvalonWorkTrailView;
  /** The chat's live presence, which says each agent's wake-up for its Stop. */
  readonly presence: ReadonlyArray<AvalonPresence>;
  /** Stops one run here; null where nothing here can be stopped. */
  readonly onStop: ((wakeupId: string) => void) | null;
  /** Where a step leads (its card, or the chat it was handed to); null for none. */
  readonly openStep: (step: AvalonWorkTrailStep) => (() => void) | null;
}) {
  const { trail } = props;
  const [open, setOpen] = useState(false);
  const grows = useAvalonTextGrows();
  const stacks = useAvalonTextStacks();
  const [lead] = trail.steps;
  if (lead === undefined) return null;
  const more = trail.steps.length - 1;
  const wakeupOf = (agentId: string | null) =>
    agentId === null
      ? null
      : (props.presence.find((presence) => presence.agentId === agentId)?.wakeupId ?? null);
  return (
    <View
      className="mx-4 rounded-2xl border border-separator bg-subtle"
      style={{ borderCurve: "continuous" }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={more > 0 ? `${lead.text}, +${more}` : lead.text}
        accessibilityState={{ expanded: open }}
        accessibilityLiveRegion="polite"
        onPress={() => setOpen(!open)}
        className="min-h-11 flex-row items-center gap-2 px-3 active:opacity-60"
      >
        <SymbolView
          name={open ? "chevron.down" : "chevron.right"}
          size={11}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
        <View className={cn("min-w-0 flex-1", !stacks && "flex-row items-center gap-2")}>
          <Text
            textRole="footnote"
            numberOfLines={avalonLines(1, grows)}
            className={cn(
              !stacks && "min-w-0 flex-1",
              lead.held ? "text-foreground-muted" : "text-foreground",
            )}
          >
            {lead.text}
            {more > 0 ? <Text className="text-foreground-muted">{` +${more}`}</Text> : null}
          </Text>
          {trail.startedAt === null ? null : (
            <AvalonTrailTimer startedAt={trail.startedAt} environmentId={props.environmentId} />
          )}
        </View>
      </Pressable>
      {open ? (
        <View className="border-t border-separator">
          <AvalonOverlayList className="gap-1 px-3 py-2">
            {trail.steps.map((step) => {
              const wakeupId = step.stop === null ? null : wakeupOf(step.agentId);
              const go = props.openStep(step);
              const words = (
                <Text textRole="footnote" numberOfLines={avalonLines(1, grows)} className="min-w-0">
                  <Text className="font-t3-medium text-foreground">{step.name}</Text>
                  <Text className="text-foreground-muted">
                    {` ${step.text}${step.detail === null ? "" : ` · ${step.detail}`}`}
                  </Text>
                </Text>
              );
              return (
                <View key={step.key} className="min-h-10 flex-row items-center gap-2">
                  {step.agentId === null ? null : (
                    <AvalonAvatar avatar={avalonAgentAvatar(step.agentId)} size="mini" />
                  )}
                  {go === null ? (
                    <View className="min-w-0 flex-1">{words}</View>
                  ) : (
                    <Pressable
                      accessibilityRole="button"
                      onPress={go}
                      className="min-h-10 min-w-0 flex-1 justify-center active:opacity-60"
                    >
                      {words}
                    </Pressable>
                  )}
                  {wakeupId === null || props.onStop === null || step.stop === null ? null : (
                    <AvalonWorkStepStop
                      state={step.stop}
                      name={step.name}
                      onStop={() => props.onStop?.(wakeupId)}
                    />
                  )}
                </View>
              );
            })}
          </AvalonOverlayList>
        </View>
      ) : null}
    </View>
  );
}

/** The one ticking text, apart so only it repaints each second; screen readers skip it. */
function AvalonTrailTimer(props: {
  readonly startedAt: string;
  readonly environmentId: EnvironmentId;
}) {
  const m = useMessages();
  const now = useVisibleSecondClock(true);
  return (
    <Text
      textRole="footnote"
      className="text-foreground-muted tabular-nums"
      importantForAccessibility="no"
      accessibilityElementsHidden
    >
      {formatWorkingTimer(props.startedAt, props.environmentId, now, m)}
    </Text>
  );
}

function AvalonWorkStepStop(props: {
  readonly state: NonNullable<AvalonWorkTrailStep["stop"]>;
  readonly name: string;
  readonly onStop: () => void;
}) {
  if (props.state === "stopping" || props.state === "finished")
    return (
      <Text textRole="footnote" className="text-foreground-muted">
        {props.state === "stopping"
          ? AVALON_WORKING_COPY.stopping
          : AVALON_WORKING_COPY.alreadyDone}
      </Text>
    );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${AVALON_WORKING_COPY.stop} ${props.name}`}
      hitSlop={8}
      onPress={props.onStop}
      className="min-h-9 justify-center rounded-full px-3 active:opacity-60"
    >
      <Text textRole="footnote" className="font-t3-medium text-danger">
        {props.state === "failed" ? AVALON_CHAT_COPY.stopAgain : AVALON_WORKING_COPY.stop}
      </Text>
    </Pressable>
  );
}
