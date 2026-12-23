import { useMessages } from "gt-react";
import { avalonNow } from "@t3tools/client-runtime/avalon/avalonNow";
import {
  AVALON_AWAY,
  avalonAwayDefault,
  avalonAwayLine,
  avalonAwayProblem,
} from "@t3tools/client-runtime/avalon/avalonAway";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, AvalonOrgId, AvalonPersonProfile } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";

import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { useAtomCommand } from "../state/use-atom-command";
import { avalonClient } from "./avalonClient";
import { useAvalonFormOpen } from "./avalonOverlayParts";
import { AvalonSettingsField, AvalonSettingsFormDialog } from "./settings/AvalonSettingsControls";
import { AvalonSettingsRow } from "./settings/AvalonSettingsLayout";

/** Away as a profile row: whoever may edit the profile opens it to set a day or say they're back. */
export function AvalonAwayRow(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly profile: AvalonPersonProfile;
  readonly mine: boolean;
  readonly mayEdit: boolean;
  /** The settings search id that lands on this row. */
  readonly searchId?: string;
}) {
  const m = useMessages();
  const { profile } = props;
  const update = useAtomCommand(avalonClient.profileUpdate, { reportFailure: false });
  const [picking, setPicking] = useAvalonFormOpen();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const line = avalonAwayLine(profile, { mine: props.mine, short: true });
  if (line === null && !props.mayEdit) return null;
  const save = async (awayUntil: string | null) => {
    setBusy(true);
    setProblem(null);
    const outcome = await update({
      environmentId: props.environmentId,
      input: { orgId: props.orgId, personId: profile.personId, awayUntil },
    });
    setBusy(false);
    if (AsyncResult.isSuccess(outcome)) return setPicking(false);
    setProblem(
      avalonFailureText(squashAtomCommandFailure(outcome), AVALON_AWAY.failed, undefined, m),
    );
  };
  const close = () => {
    setProblem(null);
    setPicking(false);
  };
  return (
    <>
      <AvalonSettingsRow
        {...(props.searchId === undefined ? {} : { searchId: props.searchId })}
        title={AVALON_AWAY.label}
        detail={line ?? AVALON_AWAY.notAway}
        {...(props.mayEdit
          ? {
              openLabel: `${AVALON_AWAY.label}: ${line ?? AVALON_AWAY.notAway}`,
              onOpen: () => setPicking(true),
            }
          : {})}
      />
      {picking ? (
        <AvalonAwayForm
          profile={profile}
          mine={props.mine}
          busy={busy}
          problem={problem}
          onSave={(day) => void save(day)}
          onBack={line === null ? null : () => void save(null)}
          onClose={close}
        />
      ) : null}
    </>
  );
}

function AvalonAwayForm(props: {
  readonly profile: AvalonPersonProfile;
  readonly mine: boolean;
  readonly busy: boolean;
  readonly problem: string | null;
  readonly onSave: (day: string) => void;
  /** Null while they aren't away. */
  readonly onBack: (() => void) | null;
  readonly onClose: () => void;
}) {
  const { profile } = props;
  const [initialDay] = useState(
    () => profile.awayUntil ?? avalonAwayDefault(avalonNow(), profile.timeZone),
  );
  const [day, setDay] = useState(initialDay);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <AvalonSettingsFormDialog
      title={AVALON_AWAY.title}
      description={props.mine ? AVALON_AWAY.mineHint : AVALON_AWAY.theirHint(profile.displayName)}
      submitLabel={AVALON_AWAY.setSubmit}
      busy={props.busy}
      problem={problem ?? props.problem}
      typed={day !== initialDay}
      secondary={
        props.onBack === null ? undefined : (
          <Button type="button" variant="outline" disabled={props.busy} onClick={props.onBack}>
            {AVALON_AWAY.back}
          </Button>
        )
      }
      onSubmit={() => {
        const wrong = avalonAwayProblem(day, avalonNow(), profile.timeZone);
        setProblem(wrong);
        if (wrong === null) props.onSave(day);
      }}
      onClose={props.onClose}
    >
      <AvalonSettingsField label={AVALON_AWAY.dayLabel}>
        {(ids) => (
          <Input
            id={ids.control}
            type="date"
            value={day}
            onChange={(event) => setDay(event.currentTarget.value)}
          />
        )}
      </AvalonSettingsField>
    </AvalonSettingsFormDialog>
  );
}
