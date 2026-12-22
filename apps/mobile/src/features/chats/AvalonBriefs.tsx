import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AVALON_BRIEFS,
  AVALON_CHECK_INS,
  AVALON_WEEKDAYS,
  avalonBriefLine,
  avalonBriefSheetFields,
  avalonBriefTitle,
  avalonCoveredLine,
  avalonBriefProblem,
  avalonBriefSave,
  avalonWeeklyBrief,
} from "@t3tools/client-runtime/avalon/avalonCheckIns";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_SCHEDULED } from "@t3tools/client-runtime/avalon/avalonScheduled";
import { avalonSameTimeZone } from "@t3tools/client-runtime/avalon/avalonTimeZone";
import { avalonFormTyped } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  AvalonBrief,
  AvalonCheckInsResult,
  AvalonOrgId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListSection } from "../../components/ui/ListSection";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsRow } from "../settings/components/SettingsRow";
import { SettingsSection } from "../settings/components/SettingsSection";
import {
  AvalonWorkLoading,
  AvalonWorkToggleRow,
  useAvalonAskBeforeDiscard,
} from "./components/AvalonWorkPieces";
import { AvalonGuideLink } from "./components/AvalonGuideLink";
import {
  refreshScheduledCheckIn,
  AvalonCheckInRows,
  AvalonClockRow,
  useCheckIns,
} from "./AvalonCheckIns";
import { FormMessage, FormShell, NO_LINK, targetOf } from "./AvalonWorkFormScreens";
import { avalonClient, refreshAvalonBriefs } from "./state/avalonClient";

interface Target {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
}

function useBriefs(target: Target) {
  const atom = avalonClient.briefs({
    environmentId: target.environmentId,
    input: { orgId: target.orgId },
  });
  const result = useAtomValue(atom);
  return {
    result,
    value: Option.getOrNull(AsyncResult.value(result)),
    refresh: () => refreshAvalonBriefs(target.environmentId, target.orgId),
  };
}

/**
 * The briefs this person receives, each opening its sheet; for the owner level the weekly brief
 * follows. An agent's other check-ins are on its page. None for who has neither.
 */
export function AvalonBriefsSection(
  props: Target & { readonly checkIns: boolean; readonly personalOnly?: boolean },
) {
  return props.checkIns ? <BriefsWithCheckIns {...props} /> : <Briefs {...props} checkIns={null} />;
}

function BriefsWithCheckIns(props: Target) {
  const { result, value, canRead } = useCheckIns(props);
  return (
    <Briefs
      {...props}
      checkIns={
        !canRead || (AsyncResult.isFailure(result) && value === null) ? null : (value ?? undefined)
      }
    />
  );
}

/** `checkIns` is null where none are shown, undefined while they load. */
function Briefs(
  props: Target & {
    readonly personalOnly?: boolean;
    readonly checkIns: AvalonCheckInsResult | null | undefined;
  },
) {
  const navigation = useNavigation();
  const m = useMessages();
  const { result, value, refresh } = useBriefs(props);
  if (value === null && AsyncResult.isFailure(result) && !props.checkIns)
    return <AvalonLoadFailed title={AVALON_BRIEFS.title} cause={result.cause} onRetry={refresh} />;
  // A teammate's morning page is a delivery preference, not an automation.
  const briefs = value?.briefs.filter((brief) => !props.personalOnly || brief.page) ?? [];
  if (props.personalOnly && briefs.length === 0) return null;
  const checkIns = props.checkIns ?? null;
  const weekly = checkIns === null ? null : avalonWeeklyBrief(checkIns.checkIns);
  const loading =
    (value === null && !AsyncResult.isFailure(result)) || props.checkIns === undefined;
  if (!loading && briefs.length === 0 && weekly === null) return null;
  const zone = briefs.length === 0 ? (checkIns?.zone ?? null) : (value?.zone ?? null);
  const separateZone =
    weekly !== null &&
    checkIns !== null &&
    zone !== null &&
    !avalonSameTimeZone(zone, checkIns.zone);
  const detail =
    briefs.length === 0 && checkIns !== null ? AVALON_CHECK_INS.detail : AVALON_BRIEFS.detail;
  return (
    <SettingsSection
      title={AVALON_BRIEFS.title}
      footer={zone === null || separateZone ? detail : `${detail} ${AVALON_CHECK_INS.zone(zone)}`}
    >
      {loading ? (
        <SettingsRow
          labelWholeWords
          icon="clock"
          label={AVALON_BRIEFS.title}
          value="…"
          valuePosition="trailing"
        />
      ) : (
        <>
          {briefs.map((brief) => (
            <SettingsRow
              labelWholeWords
              key={brief.kind}
              icon={brief.on ? "clock" : "moon"}
              label={avalonBriefTitle(brief)}
              valuePosition="below"
              // Off reads "Paused", as Scheduled calls the same item.
              value={[
                brief.on
                  ? avalonBriefLine(brief, undefined, m)
                  : `${m(AVALON_SCHEDULED.paused)} · ${avalonBriefLine({ ...brief, on: true }, undefined, m)}`,
                separateZone && zone !== null ? AVALON_CHECK_INS.zone(zone) : null,
                avalonCoveredLine(brief),
              ]
                .filter((line) => line !== null)
                .join("\n")}
              onPress={() =>
                navigation.navigate("AvalonBriefForm", {
                  environmentId: props.environmentId,
                  orgId: props.orgId,
                  kind: brief.kind,
                })
              }
            />
          ))}
          {weekly === null ? null : (
            <AvalonCheckInRows
              {...props}
              beyond={[weekly]}
              zone={separateZone ? checkIns.zone : null}
            />
          )}
        </>
      )}
      <View className="px-4 py-2">
        <AvalonGuideLink
          context="check-ins"
          environmentId={props.environmentId}
          orgId={props.orgId}
        />
      </View>
    </SettingsSection>
  );
}

export type AvalonBriefFormParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly kind: string;
  readonly scheduledTitle?: string;
};

/** One brief's time, its days for the morning one, and on or off for the others and a page. */
export function AvalonBriefFormScreen({ route }: StaticScreenProps<AvalonBriefFormParams>) {
  const target = targetOf(route.params);
  if (target === null) return <FormMessage title={AVALON_BRIEFS.title}>{NO_LINK}</FormMessage>;
  return (
    <BriefFormRead
      {...target}
      kind={route.params.kind}
      scheduledTitle={route.params.scheduledTitle}
    />
  );
}

function BriefFormRead(
  props: Target & { readonly kind: string; readonly scheduledTitle: string | undefined },
) {
  const { result, value, refresh } = useBriefs(props);
  if (value === null && AsyncResult.isFailure(result))
    return (
      <FormMessage title={AVALON_BRIEFS.title}>
        <AvalonLoadFailed
          variant="sheet"
          title={AVALON_BRIEFS.title}
          cause={result.cause}
          onRetry={refresh}
        />
      </FormMessage>
    );
  if (value === null)
    return (
      <FormMessage title={AVALON_BRIEFS.title}>
        <AvalonWorkLoading label={AVALON_BRIEFS.loading} />
      </FormMessage>
    );
  const brief = value.briefs.find((one) => one.kind === props.kind);
  if (brief === undefined || (props.scheduledTitle !== undefined && brief.page))
    return <FormMessage title={AVALON_BRIEFS.title}>{NO_LINK}</FormMessage>;
  return <BriefForm {...props} brief={brief} zone={value.zone} refresh={refresh} />;
}

function BriefForm(
  props: Target & {
    readonly brief: AvalonBrief;
    readonly scheduledTitle: string | undefined;
    readonly zone: string;
    readonly refresh: () => void;
  },
) {
  const m = useMessages();
  const navigation = useNavigation();
  const save = useAtomCommand(avalonClient.briefSave, { reportFailure: false });
  // As the form opened: a refresh while it is open must not count as the person's change.
  const [opened] = useState(props.brief);
  const [draft, setDraft] = useState(props.brief);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const leave = useAvalonAskBeforeDiscard(avalonFormTyped(opened, draft));
  const invalid = avalonBriefProblem(draft);
  const fields = avalonBriefSheetFields({ brief: draft });
  const send = async () => {
    if (saving || invalid !== null) return;
    setSaving(true);
    setProblem(null);
    const done = await save({
      environmentId: props.environmentId,
      input: { orgId: props.orgId, ...avalonBriefSave(opened, draft) },
    });
    setSaving(false);
    props.refresh();
    if (AsyncResult.isFailure(done))
      setProblem(
        avalonFailureText(squashAtomCommandFailure(done), AVALON_BRIEFS.failed, undefined, m),
      );
    else {
      if (!opened.page) refreshScheduledCheckIn(props, `checkin-${opened.kind}`);
      leave();
      navigation.goBack();
    }
  };
  return (
    <FormShell
      title={props.scheduledTitle ?? avalonBriefTitle(draft)}
      submit={AVALON_BRIEFS.save}
      saving={saving}
      canSave={invalid === null}
      problem={problem === null ? null : { kind: "failed", text: problem }}
      onSave={() => void send()}
    >
      <ListSection
        footer={[AVALON_CHECK_INS.zone(props.zone), avalonCoveredLine(draft)]
          .filter((line) => line !== null)
          .join(" ")}
      >
        {props.scheduledTitle === undefined && fields.includes("on") ? (
          <AvalonWorkToggleRow
            label={AVALON_BRIEFS.on}
            value={draft.on}
            disabled={saving}
            onValueChange={(on) => setDraft({ ...draft, on })}
          />
        ) : null}
        <AvalonClockRow
          label={AVALON_BRIEFS.time}
          around={draft.around}
          at={draft.at}
          disabled={saving}
          onPick={(at) => setDraft({ ...draft, at })}
        />
      </ListSection>
      {fields.includes("days") ? (
        <ListSection title={AVALON_BRIEFS.days}>
          {AVALON_WEEKDAYS.map(({ day, short }) => (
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
                    : [...draft.days, day].sort((a, b) => a - b),
                })
              }
            />
          ))}
        </ListSection>
      ) : null}
    </FormShell>
  );
}
