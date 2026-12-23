import {
  AVALON_AWAY,
  avalonAwayLine,
  avalonIsAway,
  avalonLeaveDraft,
  avalonLeaveFirst,
  avalonLeaveProblem,
  avalonLeaveSaved,
} from "@t3tools/client-runtime/avalon/avalonAway";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, AvalonOrgId, AvalonPersonProfile } from "@t3tools/contracts";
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
import { avalonClient } from "../state/avalonClient";
import { AvalonDayField } from "./AvalonDayField";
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
  const line = avalonAwayLine(profile, { mine: props.mine, ahead: true });
  if (line === null && !props.mayEdit) return null;
  const save = async (leave: {
    readonly awayFrom: string | null;
    readonly awayUntil: string | null;
  }) => {
    setBusy(true);
    setProblem(null);
    const outcome = await update({
      environmentId: props.environmentId,
      input: { orgId: props.orgId, personId: profile.personId, ...leave },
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
            label={avalonIsAway(profile) ? AVALON_AWAY.back : AVALON_AWAY.remove}
            loading={busy}
            disabled={busy}
            onPress={() => void save({ awayFrom: null, awayUntil: null })}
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
          onSave={async (leave) => {
            if (await save(leave)) setPicking(false);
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
  readonly onSave: (leave: ReturnType<typeof avalonLeaveSaved>) => Promise<void>;
  readonly onClose: () => void;
}) {
  const bottomInset = useUnadjustedBottomInset();
  const { profile } = props;
  const [draft, setDraft] = useState(() => avalonLeaveDraft(profile, new Date(), profile.timeZone));
  const [problem, setProblem] = useState<string | null>(null);
  const [opened] = useState(() => new Date());
  const shown = problem ?? props.problem;
  const submit = () => {
    const wrong = avalonLeaveProblem(draft, new Date(), profile.timeZone);
    setProblem(wrong);
    if (wrong === null) void props.onSave(avalonLeaveSaved(draft, new Date(), profile.timeZone));
  };
  return (
    <Sheet title={AVALON_AWAY.label} onClose={props.onClose} dismissDisabled={props.busy}>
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
            label={AVALON_AWAY.firstLabel}
            day={draft.first}
            zone={profile.timeZone ?? null}
            now={opened}
            none={null}
            disabled={props.busy}
            onPick={(next) => setDraft(avalonLeaveFirst(draft, next ?? draft.first))}
          />
          <AvalonDayField
            label={AVALON_AWAY.lastLabel}
            day={draft.last}
            zone={profile.timeZone ?? null}
            now={opened}
            none={null}
            disabled={props.busy}
            onPick={(next) => setDraft({ ...draft, last: next ?? draft.last })}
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
