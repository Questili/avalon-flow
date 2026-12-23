import { avalonGoalPreview } from "@t3tools/client-runtime/avalon/avalonMoneyForms";
import { useMessages } from "gt-react-native";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AVALON_GOALS,
  avalonGoalDraft,
  avalonGoalView,
  avalonGoalsSummary,
  type AvalonGoalDraft,
} from "@t3tools/client-runtime/avalon/avalonAttention";
import { AVALON_PINS_COPY, avalonGoalPinnable } from "@t3tools/client-runtime/avalon/avalonPins";
import { AVALON_GOAL_MEASURES, type AvalonGoal } from "@t3tools/contracts";
import { Fragment, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListSection } from "../../components/ui/ListSection";
import { RowPressable } from "../../components/ui/RowPressable";
import { cn } from "../../lib/cn";
import { useNowMinuteMs } from "../../lib/clock";
import { uuidv4 } from "../../lib/uuid";
import { AvalonCountryFirstField } from "./components/AvalonCountryFirst";
import { AvalonDayField } from "./components/AvalonDayField";
import { AvalonPinToChatSheet } from "./components/AvalonPinToChatSheet";
import { AvalonDetailSkeleton, AvalonSkeletonStatus } from "./components/AvalonSkeletons";
import { AvalonFoldSection, AvalonWorkTextField } from "./components/AvalonWorkPieces";
import { FormMessage, FormShell, NO_LINK, keyParam, targetOf } from "./AvalonWorkFormScreens";
import { avalonHaptics } from "./avalonHaptics";
import { useAvalonHomeCurrency } from "./state/useAvalonMoney";
import { useAvalonGoals } from "./state/useAvalonAttention";
import { useAvalonPinActions } from "./state/useAvalonPins";
import { useAvalonWorkZone, type AvalonWorkTarget } from "./state/useAvalonWork";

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
export function AvalonGoals(props: AvalonWorkTarget & { readonly seq: number | null }) {
  const m = useMessages();
  const navigation = useNavigation();
  const goals = useAvalonGoals(props, { enabled: true, money: true });
  const pinActions = useAvalonPinActions(props);
  const [pinning, setPinning] = useState<AvalonGoal | null>(null);
  const now = new Date(useNowMinuteMs());
  if (goals.state._tag !== "ready") return null;
  const list = goals.state.value.goals;
  if (list.length === 0 && !goals.canSave) return null;
  const base = { environmentId: String(props.environmentId), orgId: String(props.orgId) };
  // With none yet, only the way to set the first one.
  if (list.length === 0)
    return (
      <ListSection title={m(AVALON_GOALS.title)}>
        <ListActionRow
          icon="plus"
          label={AVALON_GOALS.add}
          onPress={() => navigation.navigate("AvalonGoalForm", base)}
        />
      </ListSection>
    );
  const add = goals.canSave ? (
    <ListActionRow
      icon="plus"
      label={AVALON_GOALS.add}
      onPress={() => navigation.navigate("AvalonGoalForm", base)}
    />
  ) : null;
  return (
    <>
      <AvalonFoldSection
        title={m(AVALON_GOALS.title)}
        summary={avalonGoalsSummary(list.map((goal) => avalonGoalView(goal, now)))}
      >
        {list.map((goal) => {
          const view = avalonGoalView(goal, now);
          const canPinGoal = pinActions.canPin && avalonGoalPinnable(goal);
          const status =
            view.status === "behind"
              ? AVALON_GOALS.behind
              : view.status === "reached"
                ? m(AVALON_GOALS.reachedLabel)
                : null;
          return (
            <Fragment key={goal.key}>
              <RowPressable
                accessibilityRole="button"
                accessibilityLabel={[
                  view.title,
                  view.figure,
                  status,
                  view.detail || null,
                  view.notCounted,
                  view.about,
                ]
                  .filter((part) => part !== null)
                  .join(", ")}
                disabled={!goals.canSave}
                onPress={() => navigation.navigate("AvalonGoalForm", { ...base, goal: goal.key })}
                className="bg-grouped-card"
              >
                <View className="gap-2 px-4 py-3">
                  <View className="flex-row flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <Text textRole="body" className="shrink text-foreground" numberOfLines={1}>
                      {view.title}
                    </Text>
                    <Text textRole="footnote" className="shrink text-foreground-muted">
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
                  label={AVALON_PINS_COPY.pinToChat}
                  onPress={() => setPinning(goal)}
                />
              ) : null}
            </Fragment>
          );
        })}
        {add}
      </AvalonFoldSection>
      {pinning === null ? null : (
        <AvalonPinToChatSheet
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

export type AvalonGoalFormParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly goal?: string;
};

/** Add or change a goal, as a sheet over Money. */
export function AvalonGoalFormScreen({ route }: StaticScreenProps<AvalonGoalFormParams>) {
  const target = targetOf(route.params);
  const key = keyParam(route.params.goal);
  const title = route.params.goal === undefined ? AVALON_GOALS.add : AVALON_GOALS.edit;
  if (target === null || (route.params.goal !== undefined && key === null))
    return <FormMessage title={title}>{NO_LINK}</FormMessage>;
  return <GoalFormRead {...target} goalKey={key} title={title} />;
}

function GoalFormRead(
  props: AvalonWorkTarget & { readonly goalKey: string | null; readonly title: string },
) {
  const goals = useAvalonGoals(props, { enabled: true });
  const zone = useAvalonWorkZone(props);
  if (goals.state._tag !== "ready" || !zone.read)
    return (
      <FormMessage title={props.title}>
        <AvalonSkeletonStatus label="Loading goals">
          <AvalonDetailSkeleton />
        </AvalonSkeletonStatus>
      </FormMessage>
    );
  const goal =
    props.goalKey === null
      ? null
      : (goals.state.value.goals.find((one) => one.key === props.goalKey) ?? null);
  if (props.goalKey !== null && goal === null)
    return <FormMessage title={props.title}>{NO_LINK}</FormMessage>;
  return <GoalForm target={props} goal={goal} goals={goals} title={props.title} zone={zone.zone} />;
}

function GoalForm(props: {
  readonly target: AvalonWorkTarget;
  readonly goal: AvalonGoal | null;
  readonly goals: ReturnType<typeof useAvalonGoals>;
  readonly title: string;
  readonly zone: string | null;
}) {
  const navigation = useNavigation();
  const { goal, zone } = props;
  const [requestId] = useState(uuidv4);
  const [opened] = useState(() => new Date());
  const [draft, setDraft] = useState<AvalonGoalDraft>(() => avalonGoalDraft(goal, opened, zone));
  const [saving, setSaving] = useState(false);
  const [pinning, setPinning] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const pinActions = useAvalonPinActions(props.target);
  const canPinHere = goal !== null && avalonGoalPinnable(goal) && pinActions.canPin;
  const edit = (patch: Partial<AvalonGoalDraft>) => setDraft({ ...draft, ...patch });
  const manual = draft.measure === "manual";
  const preview = avalonGoalPreview(draft, useAvalonHomeCurrency(props.target), useMessages());
  const canSave =
    draft.title.trim() !== "" &&
    draft.target.trim() !== "" &&
    /^\d{4}-\d{2}-\d{2}$/.test(draft.startsOn) &&
    /^\d{4}-\d{2}-\d{2}$/.test(draft.dueOn);
  const send = async (state?: "done" | "dropped") => {
    if (saving || !canSave) return;
    setSaving(true);
    setProblem(null);
    const current = Number(draft.current);
    const failed = await props.goals.save({
      ...(goal === null ? {} : { key: goal.key, rev: goal.rev }),
      title: draft.title.trim(),
      measure: draft.measure,
      target: draft.target.trim(),
      ...(manual && draft.current.trim() !== "" && Number.isFinite(current) ? { current } : {}),
      ...(manual ? { unit: draft.unit.trim() === "" ? null : draft.unit.trim() } : {}),
      startsOn: draft.startsOn,
      dueOn: draft.dueOn,
      ...(state === undefined ? {} : { state }),
      clientRequestId: requestId,
    });
    setSaving(false);
    if (failed !== null) return setProblem(failed);
    if (state === "done") avalonHaptics.success();
    else if (state === "dropped") avalonHaptics.warning();
    navigation.goBack();
  };
  return (
    <FormShell
      title={props.title}
      submit={AVALON_GOALS.save}
      saving={saving}
      canSave={canSave}
      problem={problem === null ? null : { kind: "failed", text: problem }}
      onSave={() => void send()}
    >
      <ListSection>
        <AvalonWorkTextField
          label={AVALON_GOALS.name}
          value={draft.title}
          autoFocus={goal === null}
          disabled={saving}
          maxLength={200}
          onChangeText={(title) => edit({ title })}
        />
      </ListSection>
      <ListSection title={AVALON_GOALS.measure}>
        {AVALON_GOAL_MEASURES.map((measure) => (
          <ListChoiceRow
            key={measure}
            label={AVALON_GOALS.measures[measure]}
            selected={draft.measure === measure}
            disabled={saving}
            onPress={() => edit({ measure })}
          />
        ))}
      </ListSection>
      <ListSection footer={preview ?? undefined}>
        <AvalonCountryFirstField
          target={props.target}
          label={AVALON_GOALS.target}
          money={draft.measure === "revenue_received"}
        >
          <AvalonWorkTextField
            label={AVALON_GOALS.target}
            value={draft.target}
            keyboard="numbers"
            disabled={saving}
            maxLength={60}
            onChangeText={(target) => edit({ target })}
          />
        </AvalonCountryFirstField>
        {manual ? (
          <>
            <AvalonWorkTextField
              label={AVALON_GOALS.current}
              value={draft.current}
              keyboard="numbers"
              disabled={saving}
              maxLength={20}
              onChangeText={(current) => edit({ current })}
            />
            <AvalonWorkTextField
              label={AVALON_GOALS.unit}
              value={draft.unit}
              disabled={saving}
              maxLength={40}
              placeholder={AVALON_GOALS.unitPlaceholder}
              onChangeText={(unit) => edit({ unit })}
            />
          </>
        ) : null}
      </ListSection>
      <ListSection>
        <AvalonDayField
          label={AVALON_GOALS.startsOn}
          day={draft.startsOn}
          zone={zone}
          now={opened}
          none={null}
          disabled={saving}
          onPick={(startsOn) => edit({ startsOn: startsOn ?? draft.startsOn })}
        />
        <AvalonDayField
          label={AVALON_GOALS.dueOn}
          day={draft.dueOn}
          zone={zone}
          now={opened}
          none={null}
          disabled={saving}
          onPick={(dueOn) => edit({ dueOn: dueOn ?? draft.dueOn })}
        />
      </ListSection>
      {goal === null ? null : (
        <ListSection>
          {canPinHere ? (
            <ListActionRow
              icon="pin"
              label={AVALON_PINS_COPY.pinToChat}
              disabled={saving}
              onPress={() => setPinning(true)}
            />
          ) : null}
          {goal.state === "open" ? (
            <ListActionRow
              icon="checkmark.circle"
              label={AVALON_GOALS.reached}
              disabled={saving}
              onPress={() => void send("done")}
            />
          ) : null}
          <ListActionRow
            icon="trash"
            tone="danger"
            label={AVALON_GOALS.remove}
            disabled={saving}
            onPress={() => void send("dropped")}
          />
        </ListSection>
      )}
      {pinning && goal !== null ? (
        <AvalonPinToChatSheet
          environmentId={props.target.environmentId}
          orgId={props.target.orgId}
          recordKey={goal.key}
          recordTitle={goal.title}
          onClose={() => setPinning(false)}
        />
      ) : null}
    </FormShell>
  );
}
