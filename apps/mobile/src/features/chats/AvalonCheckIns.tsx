import { avalonFormTyped } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonCheckIn,
  AvalonCheckInActInput,
  AvalonCheckInsResult,
} from "@t3tools/contracts/avalonPulse";
import { AvalonScheduledId } from "@t3tools/contracts/avalonScheduled";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { avalonScheduled } from "./state/avalonScheduled";
import { appAtomRegistry } from "../../state/atom-registry";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AVALON_BRIEFS,
  AVALON_CHECK_INS,
  avalonBriefProblem,
  avalonBriefSheetFields,
  avalonCheckInLine,
  avalonCheckInName,
  avalonCheckInsNameAgents,
  avalonCoveredLine,
  avalonCheckInTime,
} from "@t3tools/client-runtime/avalon/avalonCheckIns";
import { avalonClockText } from "@t3tools/client-runtime/avalon/avalonTimeZone";
import { AVALON_SET_UP_ON_COMPUTER } from "@t3tools/client-runtime/avalon/avalonNavigation";
import { AVALON_SCHEDULED } from "@t3tools/client-runtime/avalon/avalonScheduled";
import { useAvalonPendingGuard } from "@t3tools/client-runtime/avalon/react/avalonPendingGuard";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useLocale, useMessages } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { ListSection } from "../../components/ui/ListSection";
import { TimeField } from "../../components/ui/TimeField";
import { Menu } from "./components/AvalonMenu";
import { AvalonWeekdayStrip } from "./components/AvalonWeekdayStrip";
import { AVALON_ACTION_ICONS } from "./components/avalonMenus";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsRow } from "../settings/components/SettingsRow";
import {
  AvalonWorkLoading,
  AvalonWorkToggleRow,
  useAvalonAskBeforeDiscard,
} from "./components/AvalonWorkPieces";
import { FormMessage, FormShell, NO_LINK, targetOf } from "./components/AvalonFormShell";
import { avalonClient, refreshAvalonBriefs } from "./state/avalonClient";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";

interface Target {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
}

export function refreshScheduledCheckIn({ environmentId, orgId }: Target, scheduleId: string) {
  const id = AvalonScheduledId.make(`native:${scheduleId}`);
  appAtomRegistry.refresh(avalonScheduled.get({ environmentId, input: { orgId, id } }));
  for (const scope of ["mine", "everyone"] as const)
    appAtomRegistry.refresh(avalonScheduled.list({ environmentId, input: { orgId, scope } }));
}

export function useCheckIns(target: Target) {
  const atom = avalonClient.checkIns({
    environmentId: target.environmentId,
    input: { orgId: target.orgId },
  });
  const result = useAtomValue(atom);
  return {
    result,
    value: Option.getOrNull(AsyncResult.value(result)),
    refresh: () => refreshAvalonBriefs(target.environmentId, target.orgId),
    canRead: useAtomValue(avalonClient.checkInSave.permissionAtom(target.environmentId)),
  };
}

/**
 * Check-ins as Settings rows, each opening its sheet; a long press offers Run now, Change time and
 * Pause. Adding one is on the computer.
 */
export function AvalonCheckInRows(
  props: Target & { readonly beyond: ReadonlyArray<AvalonCheckIn>; readonly zone: string | null },
) {
  const navigation = useNavigation();
  const act = useAtomCommand(avalonClient.checkInAct, { reportFailure: false });
  const pending = useAvalonPendingGuard();
  const m = useMessages();
  const nameAgents = avalonCheckInsNameAgents(props.beyond);
  const open = (checkIn: AvalonCheckIn) =>
    navigation.navigate("AvalonCheckInForm", {
      environmentId: props.environmentId,
      orgId: props.orgId,
      checkIn: checkIn.scheduleId,
    });
  const tap = (checkIn: AvalonCheckIn, action: AvalonCheckInActInput["action"]) =>
    pending.runKey(checkIn.scheduleId, async () => {
      const done = await act({
        environmentId: props.environmentId,
        input: { orgId: props.orgId, scheduleId: checkIn.scheduleId, action },
      });
      refreshAvalonBriefs(props.environmentId, props.orgId);
      if (AsyncResult.isFailure(done))
        Dialog.alert(
          avalonFailureText(squashAtomCommandFailure(done), AVALON_CHECK_INS.failed, undefined, m),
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
                title: checkIn.runNowPending
                  ? AVALON_CHECK_INS.runNowPending
                  : AVALON_CHECK_INS.runNow,
                image: "play",
                attributes: { disabled: checkIn.runNowPending || busy },
              },
              { id: "time", title: AVALON_CHECK_INS.changeTime, image: "clock" },
              checkIn.on
                ? {
                    id: "turn_off",
                    title: AVALON_CHECK_INS.pause,
                    image: AVALON_ACTION_ICONS.pause,
                    attributes: { disabled: busy },
                  }
                : {
                    id: "turn_on",
                    title: AVALON_CHECK_INS.resume,
                    image: AVALON_ACTION_ICONS.resume,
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
              label={avalonCheckInName(checkIn)}
              valuePosition="below"
              value={[
                checkIn.on
                  ? avalonCheckInLine(checkIn, nameAgents, undefined, m)
                  : `${m(AVALON_SCHEDULED.paused)} · ${avalonCheckInLine(checkIn, nameAgents, undefined, m)}`,
                props.zone === null ? null : AVALON_CHECK_INS.zone(props.zone),
                avalonCoveredLine(checkIn),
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

export type AvalonCheckInFormParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly checkIn?: string;
  readonly fromScheduled?: boolean;
};

/** A brief or check-in time picked with the platform's native clock. */
export function AvalonClockRow(props: {
  readonly label: string;
  readonly at: string;
  readonly around: boolean;
  readonly disabled: boolean;
  readonly onPick: (at: string) => void;
}) {
  const locale = useLocale();
  const m = useMessages();
  return (
    <TimeField
      icon="clock"
      label={props.label}
      time={props.at || null}
      shown={avalonCheckInTime(props.at, props.around, m, locale)}
      is24Hour={avalonClockText("13:00", locale).includes("13")}
      disabled={props.disabled}
      onPick={props.onPick}
    />
  );
}

/** One check-in's sheet: its time and days, with a switch when opened directly. The rest is on the computer. */
export function AvalonCheckInFormScreen({ route }: StaticScreenProps<AvalonCheckInFormParams>) {
  const target = targetOf(route.params);
  if (target === null || route.params.checkIn === undefined)
    return (
      <FormMessage title={AVALON_CHECK_INS.title}>
        {target === null ? NO_LINK : AVALON_SET_UP_ON_COMPUTER.checkInAdd}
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
      <FormMessage title={AVALON_CHECK_INS.title}>
        <AvalonLoadFailed
          variant="sheet"
          title={AVALON_CHECK_INS.title}
          cause={result.cause}
          onRetry={refresh}
        />
      </FormMessage>
    );
  if (value === null)
    return (
      <FormMessage title={AVALON_CHECK_INS.title}>
        <AvalonWorkLoading label="Loading check-ins" />
      </FormMessage>
    );
  const checkIn = value.checkIns.find((one) => one.scheduleId === props.scheduleId) ?? null;
  if (checkIn === null) return <FormMessage title={AVALON_CHECK_INS.title}>{NO_LINK}</FormMessage>;
  return <CheckInForm {...props} checkIn={checkIn} result={value} refresh={refresh} />;
}

function CheckInForm(
  props: Target & {
    readonly checkIn: AvalonCheckIn;
    readonly fromScheduled: boolean;
    readonly result: AvalonCheckInsResult;
    readonly refresh: () => void;
  },
) {
  const m = useMessages();
  const navigation = useNavigation();
  const { checkIn, result } = props;
  const fields = avalonBriefSheetFields({ checkIn });
  const save = useAtomCommand(avalonClient.checkInSave, { reportFailure: false });
  const act = useAtomCommand(avalonClient.checkInAct, { reportFailure: false });
  const [opened] = useState({ at: checkIn.at, days: checkIn.days });
  const [draft, setDraft] = useState(opened);
  const [saving, setSaving] = useState(false);
  const leave = useAvalonAskBeforeDiscard(avalonFormTyped(opened, draft), undefined, saving);
  const [problem, setProblem] = useState<string | null>(null);
  const invalid = avalonBriefProblem(draft);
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
        avalonFailureText(squashAtomCommandFailure(done), AVALON_CHECK_INS.failed, undefined, m),
      );
    else {
      refreshScheduledCheckIn(props, checkIn.scheduleId);
      if (close) {
        leave();
        navigation.goBack();
      }
    }
  };
  const tap = (action: AvalonCheckInActInput["action"]) =>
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
      title={avalonCheckInName(checkIn)}
      submit={AVALON_CHECK_INS.save}
      saving={saving}
      canSave={invalid === null}
      problem={problem}
      onSave={send}
    >
      <ListSection
        footer={[
          AVALON_CHECK_INS.zone(result.zone),
          avalonCoveredLine(checkIn),
          `${AVALON_CHECK_INS.agent}: ${checkIn.agentName}.`,
        ]
          .filter((line) => line !== null)
          .join(" ")}
      >
        {!props.fromScheduled && fields.includes("on") ? (
          <AvalonWorkToggleRow
            label={AVALON_BRIEFS.on}
            value={checkIn.on}
            disabled={saving}
            onValueChange={(on) => tap(on ? "turn_on" : "turn_off")}
          />
        ) : null}
        <AvalonClockRow
          label={AVALON_CHECK_INS.time}
          around={checkIn.around === true}
          at={draft.at}
          disabled={saving}
          onPick={(at) => setDraft({ ...draft, at })}
        />
      </ListSection>
      <ListSection title={AVALON_CHECK_INS.days}>
        <AvalonWeekdayStrip
          days={draft.days}
          disabled={saving}
          onChange={(days) => setDraft({ ...draft, days })}
        />
      </ListSection>
    </FormShell>
  );
}
