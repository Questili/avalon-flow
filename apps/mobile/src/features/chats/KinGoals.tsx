import { KIN_GOALS, kinGoalView, kinGoalsSummary } from "@t3tools/client-runtime/kin/kinAttention";
import { KIN_PINS_COPY, kinGoalPinnable } from "@t3tools/client-runtime/kin/kinPins";
import { type KinGoal } from "@t3tools/contracts";
import { Fragment, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { RowPressable } from "../../components/ui/RowPressable";
import { cn } from "../../lib/cn";
import { useNowMinuteMs } from "../../lib/clock";
import { KinPinToChatSheet } from "./components/KinPinToChatSheet";
import { KinFoldSection } from "./components/KinWorkPieces";
import { useKinGoals } from "./state/useKinAttention";
import { useKinPinActions } from "./state/useKinPins";
import { type KinWorkTarget } from "./state/useKinWork";

/** A goal's bar: how far it has got, with a tick where its straight line stands today. */
function GoalBar(props: {
  readonly progress: number;
  readonly pace: number;
  readonly behind: boolean;
}) {
  return (
    <View className="h-1.5 w-full overflow-hidden rounded-full bg-subtle">
      <View
        className={cn(
          "absolute inset-y-0 left-0 rounded-full",
          props.behind ? "bg-warning-foreground" : "bg-primary",
        )}
        style={{ width: `${props.progress * 100}%` }}
      />
      {props.pace > 0 && props.pace < 1 ? (
        <View
          className="absolute inset-y-0 w-0.5 bg-foreground-muted"
          style={{ left: `${props.pace * 100}%` }}
        />
      ) : null}
    </View>
  );
}

/** The company's goals, one folded row in Money; absent with none (Money's Add makes one). */
export function KinGoals(props: KinWorkTarget & { readonly seq: number | null }) {
  const goals = useKinGoals(props, { enabled: true, money: true });
  const pinActions = useKinPinActions(props);
  const [pinning, setPinning] = useState<KinGoal | null>(null);
  const now = new Date(useNowMinuteMs());
  if (goals.state._tag !== "ready") return null;
  const list = goals.state.value.goals;
  if (list.length === 0) return null;
  return (
    <>
      <KinFoldSection
        title={KIN_GOALS.title}
        summary={kinGoalsSummary(list.map((goal) => kinGoalView(goal, now)))}
      >
        {list.map((goal) => {
          const view = kinGoalView(goal, now);
          const canPinGoal = pinActions.canPin && kinGoalPinnable(goal);
          const status =
            view.status === "behind"
              ? KIN_GOALS.behind
              : view.status === "reached"
                ? KIN_GOALS.reachedLabel
                : null;
          return (
            <Fragment key={goal.key}>
              <RowPressable
                accessibilityRole="button"
                accessibilityLabel={[view.title, view.figure, status, view.notCounted, view.about]
                  .filter((part) => part !== null)
                  .join(", ")}
                disabled
                className="bg-grouped-card"
              >
                <View className="gap-2 px-4 py-3">
                  <View className="flex-row items-baseline justify-between gap-3">
                    <Text textRole="body" className="shrink text-foreground" numberOfLines={1}>
                      {view.title}
                    </Text>
                    <Text textRole="footnote" className="text-foreground-muted">
                      {view.figure}
                    </Text>
                  </View>
                  <GoalBar
                    progress={view.progress}
                    pace={view.pace}
                    behind={view.status === "behind"}
                  />
                  <Text
                    textRole="footnote"
                    className={
                      view.status === "behind" ? "text-warning-foreground" : "text-foreground-muted"
                    }
                  >
                    {[status, view.detail || null].filter((part) => part !== null).join(" · ")}
                  </Text>
                  {view.notCounted === null ? null : (
                    <Text textRole="footnote" className="text-foreground-muted">
                      {view.notCounted}
                    </Text>
                  )}
                  {view.about === null ? null : (
                    <Text textRole="footnote" className="text-foreground-muted">
                      {view.about}
                    </Text>
                  )}
                </View>
              </RowPressable>
              {canPinGoal ? (
                <ListActionRow
                  icon="pin"
                  label={KIN_PINS_COPY.pinToChat}
                  onPress={() => setPinning(goal)}
                />
              ) : null}
            </Fragment>
          );
        })}
      </KinFoldSection>
      {pinning === null ? null : (
        <KinPinToChatSheet
          environmentId={props.environmentId}
          orgId={props.orgId}
          recordKey={pinning.key}
          recordTitle={pinning.title}
          onClose={() => setPinning(null)}
        />
      )}
    </>
  );
}
