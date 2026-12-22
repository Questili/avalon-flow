import {
  AVALON_AWAY,
  avalonAwayDefault,
  avalonAwayLine,
  avalonAwayProblem,
} from "@t3tools/client-runtime/avalon/avalonAway";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_HAND_OVER,
  avalonHandOverChoices,
} from "@t3tools/client-runtime/avalon/avalonHandOver";
import { avalonWorkAssignees } from "@t3tools/client-runtime/avalon/avalonWork";
import {
  AVALON_PEOPLE_PICKER,
  type AvalonPeoplePickerRow,
} from "@t3tools/client-runtime/avalon/avalonWorkList";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  AvalonOrgId,
  AvalonPersonProfile,
  AvalonRecordKey,
  AvalonWorkPrincipal,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { ScreenScrollView } from "../../../components/ui/ScreenScrollView";
import * as Dialog from "../../../components/ui/Dialog";
import { ErrorBanner } from "../../../components/ui/ErrorBanner";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { Sheet } from "../../../components/ui/Sheet";
import { useAtomCommand } from "../../../state/use-atom-command";
import { avalonClient } from "../state/avalonClient";
import { useAvalonWorkDirectory } from "../state/useAvalonWork";
import { AvalonDayField } from "./AvalonDayField";
import { AvalonPeoplePicker } from "./AvalonPeoplePicker";
import { useUnadjustedBottomInset } from "../../../components/ui/useBarInset";

/** Compact inline Away row for grouping inside a shared card alongside Working hours. */
export function AvalonAwayCompactRow(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly profile: AvalonPersonProfile;
  readonly mine: boolean;
  readonly mayEdit: boolean;
}) {
  const m = useMessages();
  const gt = useGT();
  const { profile } = props;
  const update = useAtomCommand(avalonClient.profileUpdate, { reportFailure: false });
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const line = avalonAwayLine(profile, { mine: props.mine });
  if (line === null && !props.mayEdit) return null;
  const save = async (awayUntil: string | null) => {
    setBusy(true);
    setProblem(null);
    const outcome = await update({
      environmentId: props.environmentId,
      input: { orgId: props.orgId, personId: profile.personId, awayUntil },
    });
    setBusy(false);
    if (AsyncResult.isSuccess(outcome)) return true;
    setProblem(
      avalonFailureText(squashAtomCommandFailure(outcome), AVALON_AWAY.failed, undefined, m),
    );
    return false;
  };
  const detail = line ?? gt`Available`;
  return (
    <>
      {props.mayEdit ? (
        <ListActionRow
          icon="calendar.badge.clock"
          label={AVALON_AWAY.label}
          detail={detail}
          loading={busy}
          disabled={busy}
          accessibilityLabel={`${AVALON_AWAY.label}: ${detail}`}
          onPress={() => setPicking(true)}
        />
      ) : (
        <View className="flex-row items-center justify-between bg-grouped-card px-4 py-3">
          <Text textRole="body" className="text-foreground">
            {AVALON_AWAY.label}
          </Text>
          <Text textRole="body" className="text-foreground-muted">
            {detail}
          </Text>
        </View>
      )}
      {props.mayEdit && line !== null ? (
        <View className="border-t border-border-subtle">
          <ListActionRow
            icon="arrow.uturn.backward"
            label={AVALON_AWAY.back}
            loading={busy}
            disabled={busy}
            onPress={() => void save(null)}
          />
        </View>
      ) : null}
      {problem === null ? null : (
        <Text textRole="footnote" className="px-4 pb-2 text-danger-foreground">
          {problem}
        </Text>
      )}
      {picking ? (
        <AvalonAwaySheet
          profile={profile}
          mine={props.mine}
          busy={busy}
          problem={problem}
          onSave={async (day) => {
            if (await save(day)) setPicking(false);
          }}
          onClose={() => {
            setProblem(null);
            setPicking(false);
          }}
        />
      ) : null}
    </>
  );
}

function AvalonAwaySheet(props: {
  readonly profile: AvalonPersonProfile;
  readonly mine: boolean;
  readonly busy: boolean;
  readonly problem: string | null;
  readonly onSave: (day: string) => Promise<void>;
  readonly onClose: () => void;
}) {
  const bottomInset = useUnadjustedBottomInset();
  const { profile } = props;
  const [day, setDay] = useState(
    () => profile.awayUntil ?? avalonAwayDefault(new Date(), profile.timeZone),
  );
  const [problem, setProblem] = useState<string | null>(null);
  const [opened] = useState(() => new Date());
  const shown = problem ?? props.problem;
  const submit = () => {
    const wrong = avalonAwayProblem(day, new Date(), profile.timeZone);
    setProblem(wrong);
    if (wrong === null) void props.onSave(day);
  };
  return (
    <Sheet title={AVALON_AWAY.title} onClose={props.onClose} dismissDisabled={props.busy}>
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-4 px-4 pt-2"
        contentContainerStyle={{ paddingBottom: 40 + bottomInset }}
      >
        <Text textRole="footnote" className="text-foreground-muted">
          {props.mine ? AVALON_AWAY.mineHint : AVALON_AWAY.theirHint(profile.displayName)}
        </Text>
        <ListSection>
          <AvalonDayField
            label={AVALON_AWAY.dayLabel}
            day={day}
            zone={profile.timeZone ?? null}
            now={opened}
            none={null}
            disabled={props.busy}
            onPick={(next) => setDay(next ?? day)}
          />
        </ListSection>
        {shown === null ? null : <ErrorBanner message={shown} />}
        <Button
          label={props.busy ? AVALON_AWAY.saving : AVALON_AWAY.save}
          loading={props.busy}
          disabled={props.busy}
          fullWidth
          onPress={submit}
        />
      </ScreenScrollView>
    </Sheet>
  );
}

type Counted =
  | { readonly keys: ReadonlyArray<AvalonRecordKey> }
  | { readonly problem: string }
  | null;

/**
 * "Give all open tasks to…": counts what `from` holds, asks once whom to, moves them all, and
 * offers Undo, which gives exactly those back.
 */
export function AvalonHandOverRow(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly from: AvalonWorkPrincipal;
  /** Null for the viewer's own tasks. */
  readonly fromName: string | null;
  readonly separated?: boolean;
  readonly onDone?: (moved: number) => void;
}) {
  const m = useMessages();
  const { environmentId, orgId, from } = props;
  const handOver = useAtomCommand(avalonClient.workHandOver, { reportFailure: false });
  const [open, setOpen] = useState(false);
  const [counted, setCounted] = useState<Counted>(null);
  const [given, setGiven] = useState<{
    readonly text: string;
    readonly to: AvalonWorkPrincipal;
    readonly keys: ReadonlyArray<AvalonRecordKey>;
  } | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const ask = () => {
    setCounted(null);
    setOpen(true);
    void handOver({ environmentId, input: { orgId, from, to: from, dryRun: true } }).then(
      (outcome) =>
        setCounted(
          AsyncResult.isSuccess(outcome)
            ? { keys: outcome.value.keys }
            : {
                problem: avalonFailureText(
                  squashAtomCommandFailure(outcome),
                  AVALON_HAND_OVER.failed,
                  undefined,
                  m,
                ),
              },
        ),
    );
  };
  const undo = async () => {
    if (given === null) return;
    const { to, keys } = given;
    setGiven(null);
    const back = await handOver({ environmentId, input: { orgId, from: to, to: from, keys } });
    setSaid(
      AsyncResult.isSuccess(back)
        ? AVALON_HAND_OVER.undone
        : avalonFailureText(squashAtomCommandFailure(back), AVALON_HAND_OVER.failed, undefined, m),
    );
  };
  return (
    <>
      <View className={props.separated ? "border-t border-border-subtle" : undefined}>
        <ListActionRow
          icon="arrow.right.circle"
          label={props.fromName === null ? AVALON_HAND_OVER.mineAction : AVALON_HAND_OVER.action}
          onPress={ask}
        />
      </View>
      {given === null ? null : (
        <View className="px-2 pb-2">
          <Notice
            message={given.text}
            action={{ label: AVALON_HAND_OVER.undo, onPress: () => void undo() }}
            onDismiss={() => setGiven(null)}
          />
        </View>
      )}
      {said === null ? null : (
        <View className="px-2 pb-2">
          <Notice message={said} onDismiss={() => setSaid(null)} />
        </View>
      )}
      {open ? (
        <AvalonHandOverSheet
          {...props}
          counted={counted}
          onClose={() => setOpen(false)}
          onGiven={(result) => {
            setSaid(null);
            setGiven(result.keys.length === 0 ? null : result);
            if (result.keys.length === 0) setSaid(result.text);
            props.onDone?.(result.keys.length);
          }}
        />
      ) : null}
    </>
  );
}

export function AvalonHandOverSheet(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly from: AvalonWorkPrincipal;
  readonly fromName: string | null;
  readonly counted: Counted;
  readonly onGiven: (given: {
    readonly text: string;
    readonly to: AvalonWorkPrincipal;
    readonly keys: ReadonlyArray<AvalonRecordKey>;
  }) => void;
  readonly onClose: () => void;
}) {
  const m = useMessages();
  const bottomInset = useUnadjustedBottomInset();
  const gt = useGT();
  const { environmentId, orgId, from } = props;
  const handOver = useAtomCommand(avalonClient.workHandOver, { reportFailure: false });
  const directory = useAvalonWorkDirectory({ environmentId, orgId }, true);
  const assignees = avalonWorkAssignees({ ...directory, orgId, current: from });
  // Today's choices, through the one picker: anyone but who holds them now, and nobody invited.
  const open = <T extends { readonly invited?: boolean | undefined }>(rows: ReadonlyArray<T>) =>
    rows.filter((choice) => choice.invited !== true);
  const choices = {
    leads: open(avalonHandOverChoices(assignees.leads, from)),
    people: open(avalonHandOverChoices(assignees.people, from)),
  };
  const counted = props.counted !== null && "keys" in props.counted ? props.counted : null;
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const problem =
    failed ?? (props.counted !== null && "problem" in props.counted ? props.counted.problem : null);
  const count = counted?.keys.length ?? 0;
  const give = async (choice: AvalonPeoplePickerRow) => {
    if (counted === null || busy) return;
    setBusy(true);
    setFailed(null);
    const outcome = await handOver({
      environmentId,
      input: { orgId, from, to: choice.principal, keys: counted.keys },
    });
    setBusy(false);
    if (!AsyncResult.isSuccess(outcome))
      return setFailed(
        avalonFailureText(squashAtomCommandFailure(outcome), AVALON_HAND_OVER.failed, undefined, m),
      );
    const moved = outcome.value.keys;
    props.onGiven({
      text: `${AVALON_HAND_OVER.done(moved.length, choice.name)}${AVALON_HAND_OVER.kept(outcome.value.kept)}`,
      to: choice.principal,
      keys: moved,
    });
    props.onClose();
  };
  const title =
    counted === null
      ? props.fromName === null
        ? AVALON_HAND_OVER.mineAction
        : AVALON_HAND_OVER.action
      : count === 0
        ? AVALON_HAND_OVER.none(props.fromName)
        : AVALON_HAND_OVER.title(count, props.fromName);
  return (
    <Sheet title={title} onClose={props.onClose} dismissDisabled={busy}>
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-4 px-4 pt-2"
        contentContainerStyle={{ paddingBottom: 40 + bottomInset }}
      >
        {problem === null ? null : <ErrorBanner message={problem} />}
        {counted === null && problem === null ? (
          <View className="items-center gap-3 py-6">
            <AppActivityIndicator />
            <Text textRole="footnote" className="text-center text-foreground-muted">
              {gt`Finding who can take these…`}
            </Text>
          </View>
        ) : count === 0 ? null : (
          <>
            <Text textRole="footnote" className="text-foreground-muted">
              {AVALON_HAND_OVER.hint}
            </Text>
            <AvalonPeoplePicker
              choices={choices}
              me={directory.names.me}
              agentLine={AVALON_PEOPLE_PICKER.agentStarts}
              picked={[]}
              disabled={busy}
              onPress={(choice) =>
                Dialog.confirm({
                  title: AVALON_HAND_OVER.title(count, props.fromName),
                  message: `${AVALON_HAND_OVER.pick} ${choice.name}`,
                  confirmText: AVALON_HAND_OVER.confirm(count),
                  onConfirm: () => void give(choice),
                })
              }
            />
          </>
        )}
        {busy ? (
          <Text textRole="footnote" className="text-center text-foreground-muted">
            {AVALON_HAND_OVER.giving}
          </Text>
        ) : null}
      </ScreenScrollView>
    </Sheet>
  );
}
