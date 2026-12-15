import { KinScheduledId } from "@t3tools/contracts";
import { kinScheduled } from "./state/kinScheduled";
import { appAtomRegistry } from "../../state/atom-registry";
import { KinLoadFailed } from "./components/KinLoadFailed";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  KIN_BRIEFS,
  KIN_CHECK_INS,
  KIN_WEEKDAYS,
  kinBriefProblem,
  kinBriefSheetFields,
  kinCheckInLine,
  kinCheckInName,
  kinCheckInsNameAgents,
  kinCheckInPipeline,
  kinClockChoices,
  kinCoveredLine,
  kinCheckInTime,
} from "@t3tools/client-runtime/kin/kinCheckIns";
import { KIN_SET_UP_ON_COMPUTER } from "@t3tools/client-runtime/kin/kinNavigation";
import { KIN_SCHEDULED } from "@t3tools/client-runtime/kin/kinScheduled";
import { useKinPendingGuard } from "@t3tools/client-runtime/kin/react/kinPendingGuard";
import type {
  KinCheckIn,
  KinCheckInActInput,
  KinCheckInsResult,
  KinOrgId,
  EnvironmentId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useMessages } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListSection } from "../../components/ui/ListSection";
import { Menu } from "../../components/ui/Menu";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsRow } from "../settings/components/SettingsRow";
import { KinWorkLoading, KinWorkToggleRow } from "./components/KinWorkPieces";
import { FormMessage, FormShell, NO_LINK, targetOf } from "./KinWorkFormScreens";
import { kinClient, refreshKinBriefs } from "./state/kinClient";
import { kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";

interface Target {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
}

export function refreshScheduledCheckIn({ environmentId, orgId }: Target, scheduleId: string) {
  const id = KinScheduledId.make(`native:${scheduleId}`);
  appAtomRegistry.refresh(kinScheduled.get({ environmentId, input: { orgId, id } }));
  for (const scope of ["mine", "everyone"] as const)
    appAtomRegistry.refresh(kinScheduled.list({ environmentId, input: { orgId, scope } }));
}

export function useCheckIns(target: Target) {
  const atom = kinClient.checkIns({
    environmentId: target.environmentId,
    input: { orgId: target.orgId },
  });
  const result = useAtomValue(atom);
  return {
    result,
    value: Option.getOrNull(AsyncResult.value(result)),
    refresh: () => refreshKinBriefs(target.environmentId, target.orgId),
    canRead: useAtomValue(kinClient.checkInSave.permissionAtom(target.environmentId)),
  };
}

/**
 * Check-ins as Settings rows, each opening its sheet; a long press offers Run now, Change time and
 * Pause. Adding one is on the computer.
 */
export function KinCheckInRows(
  props: Target & { readonly beyond: ReadonlyArray<KinCheckIn>; readonly zone: string | null },
) {
  const navigation = useNavigation();
  const act = useAtomCommand(kinClient.checkInAct, { reportFailure: false });
  const pending = useKinPendingGuard();
  const m = useMessages();
  const nameAgents = kinCheckInsNameAgents(props.beyond);
  const open = (checkIn: KinCheckIn) =>
    navigation.navigate("KinCheckInForm", {
      environmentId: props.environmentId,
      orgId: props.orgId,
      checkIn: checkIn.scheduleId,
    });
  const tap = (checkIn: KinCheckIn, action: KinCheckInActInput["action"]) =>
    pending.runKey(checkIn.scheduleId, async () => {
      const done = await act({
        environmentId: props.environmentId,
        input: { orgId: props.orgId, scheduleId: checkIn.scheduleId, action },
      });
      refreshKinBriefs(props.environmentId, props.orgId);
      if (AsyncResult.isFailure(done))
        Dialog.alert(
          kinFailureText(squashAtomCommandFailure(done), KIN_CHECK_INS.failed, undefined, m),
        );
    });
  return (
    <>
      {props.beyond.map((checkIn) => {
        const busy = pending.isBusy(checkIn.scheduleId);
        return (
          <Menu
            key={checkIn.scheduleId}
            shouldOpenOnLongPress
            actions={[
              {
                id: "run_now",
                title: checkIn.runNowPending ? KIN_CHECK_INS.runNowPending : KIN_CHECK_INS.runNow,
                image: "play",
                attributes: { disabled: checkIn.runNowPending || busy },
              },
              { id: "time", title: KIN_CHECK_INS.changeTime, image: "clock" },
              checkIn.on
                ? {
                    id: "turn_off",
                    title: KIN_CHECK_INS.pause,
                    image: "pause",
                    attributes: { disabled: busy },
                  }
                : {
                    id: "turn_on",
                    title: KIN_CHECK_INS.resume,
                    image: "play.circle",
                    attributes: { disabled: busy },
                  },
            ]}
            onPressAction={({ nativeEvent }) => {
              const picked = nativeEvent.event;
              if (picked === "time") return open(checkIn);
              if (picked === "run_now" || picked === "turn_off" || picked === "turn_on")
                void tap(checkIn, picked);
            }}
          >
            <SettingsRow
              labelWholeWords
              icon={checkIn.on ? "clock" : "moon"}
              label={kinCheckInName(checkIn)}
              valuePosition="below"
              value={[
                checkIn.on
                  ? kinCheckInLine(checkIn, nameAgents, undefined, m)
                  : `${m(KIN_SCHEDULED.paused)} · ${kinCheckInLine(checkIn, nameAgents, undefined, m)}`,
                props.zone === null ? null : KIN_CHECK_INS.zone(props.zone),
                kinCoveredLine(checkIn),
              ]
                .filter((line) => line !== null)
                .join("\n")}
              onPress={() => open(checkIn)}
            />
          </Menu>
        );
      })}
    </>
  );
}

export type KinCheckInFormParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly checkIn?: string;
  readonly fromScheduled?: boolean;
};

/** A brief's time from a list of half hours, never typed. */
export function KinClockRow(props: {
  readonly label: string;
  readonly at: string;
  readonly around: boolean;
  readonly disabled: boolean;
  readonly onPick: (at: string) => void;
}) {
  const m = useMessages();
  const time = (at: string) => kinCheckInTime(at, props.around, m);
  return (
    <Menu
      actions={kinClockChoices(props.at).map((at) => ({
        id: at,
        title: time(at),
        state: at === props.at ? ("on" as const) : ("off" as const),
      }))}
      onPressAction={({ nativeEvent }) => {
        if (nativeEvent.event !== props.at) props.onPick(nativeEvent.event);
      }}
    >
      <SettingsRow
        labelWholeWords
        icon="clock"
        label={props.label}
        value={time(props.at)}
        valuePosition={props.around ? "below" : "trailing"}
        disabled={props.disabled}
      />
    </Menu>
  );
}

/** One check-in's sheet: its time and days, with a switch when opened directly. The rest is on the computer. */
export function KinCheckInFormScreen({ route }: StaticScreenProps<KinCheckInFormParams>) {
  const target = targetOf(route.params);
  if (target === null || route.params.checkIn === undefined)
    return (
      <FormMessage title={KIN_CHECK_INS.title}>
        {target === null ? NO_LINK : KIN_SET_UP_ON_COMPUTER.checkInAdd}
      </FormMessage>
    );
  return (
    <CheckInFormRead
      {...target}
      scheduleId={route.params.checkIn}
      fromScheduled={route.params.fromScheduled === true}
    />
  );
}

function CheckInFormRead(
  props: Target & { readonly scheduleId: string; readonly fromScheduled: boolean },
) {
  const { result, value, refresh } = useCheckIns(props);
  if (value === null && AsyncResult.isFailure(result))
    return (
      <FormMessage title={KIN_CHECK_INS.title}>
        <KinLoadFailed
          variant="sheet"
          title={KIN_CHECK_INS.title}
          cause={result.cause}
          onRetry={refresh}
        />
      </FormMessage>
    );
  if (value === null)
    return (
      <FormMessage title={KIN_CHECK_INS.title}>
        <KinWorkLoading label="Loading check-ins" />
      </FormMessage>
    );
  const checkIn = value.checkIns.find((one) => one.scheduleId === props.scheduleId) ?? null;
  if (checkIn === null) return <FormMessage title={KIN_CHECK_INS.title}>{NO_LINK}</FormMessage>;
  return <CheckInForm {...props} checkIn={checkIn} result={value} refresh={refresh} />;
}

function CheckInForm(
  props: Target & {
    readonly checkIn: KinCheckIn;
    readonly fromScheduled: boolean;
    readonly result: KinCheckInsResult;
    readonly refresh: () => void;
  },
) {
  const m = useMessages();
  const navigation = useNavigation();
  const { checkIn, result } = props;
  const fields = kinBriefSheetFields({ checkIn });
  const save = useAtomCommand(kinClient.checkInSave, { reportFailure: false });
  const act = useAtomCommand(kinClient.checkInAct, { reportFailure: false });
  const [draft, setDraft] = useState({ at: checkIn.at, days: checkIn.days });
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const invalid = kinBriefProblem(draft);
  const environmentId = props.environmentId;

  const finish = async (
    outcome: Promise<AsyncResult.AsyncResult<unknown, unknown>>,
    close: boolean,
  ) => {
    setSaving(true);
    setProblem(null);
    const done = await outcome;
    setSaving(false);
    props.refresh();
    if (AsyncResult.isFailure(done))
      setProblem(
        kinFailureText(squashAtomCommandFailure(done), KIN_CHECK_INS.failed, undefined, m),
      );
    else {
      refreshScheduledCheckIn(props, checkIn.scheduleId);
      if (close) navigation.goBack();
    }
  };
  const tap = (action: KinCheckInActInput["action"]) =>
    void finish(
      act({ environmentId, input: { orgId: props.orgId, scheduleId: checkIn.scheduleId, action } }),
      false,
    );
  const send = () => {
    if (saving || invalid !== null) return;
    void finish(
      save({
        environmentId,
        input: {
          orgId: props.orgId,
          scheduleId: checkIn.scheduleId,
          agentId: checkIn.agentId,
          title: checkIn.title,
          what: checkIn.what,
          at: draft.at,
          days: draft.days,
        },
      }),
      true,
    );
  };

  return (
    <FormShell
      title={kinCheckInName(checkIn)}
      submit={KIN_CHECK_INS.save}
      saving={saving}
      canSave={invalid === null}
      problem={problem === null ? null : { kind: "failed", text: problem }}
      onSave={send}
    >
      <ListSection
        footer={[
          KIN_CHECK_INS.zone(result.zone),
          kinCoveredLine(checkIn),
          `${KIN_CHECK_INS.agent}: ${checkIn.agentName}.`,
        ]
          .filter((line) => line !== null)
          .join(" ")}
      >
        {!props.fromScheduled && fields.includes("on") ? (
          <KinWorkToggleRow
            label={KIN_BRIEFS.on}
            value={checkIn.on}
            disabled={saving}
            onValueChange={(on) => tap(on ? "turn_on" : "turn_off")}
          />
        ) : null}
        <KinClockRow
          label={KIN_CHECK_INS.time}
          around={checkIn.around === true}
          at={draft.at}
          disabled={saving}
          onPick={(at) => setDraft({ ...draft, at })}
        />
      </ListSection>
      <ListSection title={KIN_CHECK_INS.days}>
        {KIN_WEEKDAYS.map(({ day, short }) => (
          <ListChoiceRow
            key={day}
            label={short}
            selected={draft.days.includes(day)}
            disabled={saving}
            onPress={() =>
              setDraft({
                ...draft,
                days: draft.days.includes(day)
                  ? draft.days.filter((each) => each !== day)
                  : [...draft.days, day],
              })
            }
          />
        ))}
      </ListSection>
      {fields.includes("pipeline") ? (
        <ListSection footer={KIN_CHECK_INS.pipelineDetail}>
          <KinWorkToggleRow
            label={KIN_CHECK_INS.pipeline}
            value={kinCheckInPipeline(checkIn) === true}
            disabled={saving}
            onValueChange={(on) => tap(on ? "numbers_on" : "numbers_off")}
          />
        </ListSection>
      ) : null}
    </FormShell>
  );
}
