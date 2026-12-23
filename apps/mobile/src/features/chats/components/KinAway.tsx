import {
  KIN_AWAY,
  kinAwayDefault,
  kinAwayLine,
  kinAwayProblem,
} from "@t3tools/client-runtime/kin/kinAway";
import { kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, KinOrgId, KinPersonProfile } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { ScreenScrollView } from "../../../components/ui/ScreenScrollView";
import { ErrorBanner } from "../../../components/ui/ErrorBanner";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListSection } from "../../../components/ui/ListSection";
import { Sheet } from "../../../components/ui/Sheet";
import { useAtomCommand } from "../../../state/use-atom-command";
import { kinClient } from "../state/kinClient";
import { KinDayField } from "./KinDayField";
import { useUnadjustedBottomInset } from "../../../components/ui/useBarInset";

/** Compact inline Away row for grouping inside a shared card alongside Working hours. */
export function KinAwayCompactRow(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly profile: KinPersonProfile;
  readonly mine: boolean;
  readonly mayEdit: boolean;
}) {
  const m = useMessages();
  const gt = useGT();
  const { profile } = props;
  const update = useAtomCommand(kinClient.profileUpdate, { reportFailure: false });
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const line = kinAwayLine(profile, { mine: props.mine });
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
    setProblem(kinFailureText(squashAtomCommandFailure(outcome), KIN_AWAY.failed, undefined, m));
    return false;
  };
  const detail = line ?? gt`Available`;
  return (
    <>
      {props.mayEdit ? (
        <ListActionRow
          icon="calendar.badge.clock"
          label={KIN_AWAY.label}
          detail={detail}
          loading={busy}
          disabled={busy}
          accessibilityLabel={`${KIN_AWAY.label}: ${detail}`}
          onPress={() => setPicking(true)}
        />
      ) : (
        <View className="flex-row items-center justify-between bg-grouped-card px-4 py-3">
          <Text textRole="body" className="text-foreground">
            {KIN_AWAY.label}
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
            label={KIN_AWAY.back}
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
        <KinAwaySheet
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

function KinAwaySheet(props: {
  readonly profile: KinPersonProfile;
  readonly mine: boolean;
  readonly busy: boolean;
  readonly problem: string | null;
  readonly onSave: (day: string) => Promise<void>;
  readonly onClose: () => void;
}) {
  const bottomInset = useUnadjustedBottomInset();
  const { profile } = props;
  const [day, setDay] = useState(
    () => profile.awayUntil ?? kinAwayDefault(new Date(), profile.timeZone),
  );
  const [problem, setProblem] = useState<string | null>(null);
  const [opened] = useState(() => new Date());
  const shown = problem ?? props.problem;
  const submit = () => {
    const wrong = kinAwayProblem(day, new Date(), profile.timeZone);
    setProblem(wrong);
    if (wrong === null) void props.onSave(day);
  };
  return (
    <Sheet title={KIN_AWAY.title} onClose={props.onClose} dismissDisabled={props.busy}>
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-4 px-4 pt-2"
        contentContainerStyle={{ paddingBottom: 40 + bottomInset }}
      >
        <Text textRole="footnote" className="text-foreground-muted">
          {props.mine ? KIN_AWAY.mineHint : KIN_AWAY.theirHint(profile.displayName)}
        </Text>
        <ListSection>
          <KinDayField
            label={KIN_AWAY.dayLabel}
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
          label={props.busy ? KIN_AWAY.saving : KIN_AWAY.save}
          loading={props.busy}
          disabled={props.busy}
          fullWidth
          onPress={submit}
        />
      </ScreenScrollView>
    </Sheet>
  );
}
