import { useMessages } from "gt-react";
import { avalonNow } from "@t3tools/client-runtime/avalon/avalonNow";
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
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonPersonProfile } from "@t3tools/contracts/avalonPeople";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";

import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { useAtomCommand } from "../state/use-atom-command";
import { avalonClient } from "./avalonClient";
import { useAvalonFormOpen } from "./avalonOverlayParts";
import { AvalonSettingsField, AvalonSettingsFormDialog } from "./settings/AvalonSettingsControls";
import { AvalonSettingsRow } from "./settings/AvalonSettingsLayout";

/** Away as a profile row: whoever may edit the profile opens it to set two days or say they're back. */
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
  const line = avalonAwayLine(profile, { mine: props.mine, short: true, ahead: true });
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
          onSave={(leave) => void save(leave)}
          onBack={line === null ? null : () => void save({ awayFrom: null, awayUntil: null })}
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
  readonly onSave: (leave: ReturnType<typeof avalonLeaveSaved>) => void;
  /** Null while they have no leave. */
  readonly onBack: (() => void) | null;
  readonly onClose: () => void;
}) {
  const { profile } = props;
  const [initial] = useState(() => avalonLeaveDraft(profile, avalonNow(), profile.timeZone));
  const [draft, setDraft] = useState(initial);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <AvalonSettingsFormDialog
      title={AVALON_AWAY.label}
      description={props.mine ? AVALON_AWAY.mineHint : AVALON_AWAY.theirHint(profile.displayName)}
      submitLabel={AVALON_AWAY.setSubmit}
      busy={props.busy}
      problem={problem ?? props.problem}
      typed={draft.first !== initial.first || draft.last !== initial.last}
      secondary={
        props.onBack === null ? undefined : (
          <Button type="button" variant="outline" disabled={props.busy} onClick={props.onBack}>
            {avalonIsAway(profile) ? AVALON_AWAY.back : AVALON_AWAY.remove}
          </Button>
        )
      }
      onSubmit={() => {
        const wrong = avalonLeaveProblem(draft, avalonNow(), profile.timeZone);
        setProblem(wrong);
        if (wrong === null) props.onSave(avalonLeaveSaved(draft, avalonNow(), profile.timeZone));
      }}
      onClose={props.onClose}
    >
      <AvalonSettingsField label={AVALON_AWAY.firstLabel}>
        {(ids) => (
          <Input
            id={ids.control}
            type="date"
            value={draft.first}
            onChange={(event) => setDraft(avalonLeaveFirst(draft, event.currentTarget.value))}
          />
        )}
      </AvalonSettingsField>
      <AvalonSettingsField label={AVALON_AWAY.lastLabel}>
        {(ids) => (
          <Input
            id={ids.control}
            type="date"
            value={draft.last}
            onChange={(event) => setDraft({ ...draft, last: event.currentTarget.value })}
          />
        )}
      </AvalonSettingsField>
    </AvalonSettingsFormDialog>
  );
}
