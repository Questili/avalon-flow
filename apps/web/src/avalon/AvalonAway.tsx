import { useMessages } from "gt-react";
import { avalonNow } from "@t3tools/client-runtime/avalon/avalonNow";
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
import { AVALON_PEOPLE_PICKER } from "@t3tools/client-runtime/avalon/avalonWorkList";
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

import { Alert, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { useAtomCommand } from "../state/use-atom-command";
import { avalonClient } from "./avalonClient";
import { useAvalonFormOpen } from "./avalonOverlayParts";
import { AvalonSettingsField, AvalonSettingsFormDialog } from "./settings/AvalonSettingsControls";
import { AvalonSettingsRow } from "./settings/AvalonSettingsLayout";
import { AvalonPeoplePickerList } from "./AvalonPeoplePicker";
import { toastAvalonUndo } from "./avalonUndoToast";
import { useAvalonWorkDirectory } from "./useAvalonWork";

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

type Counted =
  | { readonly keys: ReadonlyArray<AvalonRecordKey> }
  | { readonly problem: string }
  | null;

/** What `from` holds open now, read when the dialog is asked for. */
function useAvalonHandOverCount(environmentId: EnvironmentId, orgId: AvalonOrgId) {
  const m = useMessages();
  const handOver = useAtomCommand(avalonClient.workHandOver, { reportFailure: false });
  const [counted, setCounted] = useState<Counted>(null);
  const ask = (from: AvalonWorkPrincipal) => {
    setCounted(null);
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
  return { counted, ask };
}

/**
 * "Give all open tasks to…": counts what `from` holds, asks once whom to, moves them all, and
 * offers Undo, which gives exactly those back.
 */
export function AvalonHandOverButton(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly from: AvalonWorkPrincipal;
  /** Null for the viewer's own tasks. */
  readonly fromName: string | null;
  readonly label?: string;
  /** `xs` on a section's title line. */
  readonly size?: "xs" | "sm";
  readonly onDone?: (moved: number) => void;
}) {
  const [open, setOpen] = useAvalonFormOpen();
  const { counted, ask } = useAvalonHandOverCount(props.environmentId, props.orgId);
  return (
    <>
      <Button
        size={props.size ?? "sm"}
        variant="outline"
        className="self-start"
        onClick={() => {
          ask(props.from);
          setOpen(true);
        }}
      >
        {props.label ??
          (props.fromName === null ? AVALON_HAND_OVER.mineAction : AVALON_HAND_OVER.action)}
      </Button>
      {open ? (
        <AvalonHandOverDialog {...props} counted={counted} onClose={() => setOpen(false)} />
      ) : null}
    </>
  );
}

function AvalonHandOverDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly from: AvalonWorkPrincipal;
  readonly fromName: string | null;
  /** What they hold, once read (`useAvalonHandOverCount`). */
  readonly counted: Counted;
  readonly onDone?: (moved: number) => void;
  readonly onClose: () => void;
}) {
  const m = useMessages();
  const { environmentId, orgId, from } = props;
  const handOver = useAtomCommand(avalonClient.workHandOver, { reportFailure: false });
  const directory = useAvalonWorkDirectory({ environmentId, orgId }, true);
  const assignees = avalonWorkAssignees({ ...directory, orgId, current: from });
  // Today's choices, through the one picker: anyone but who holds them now, and nobody invited.
  const open = <T extends { readonly invited?: boolean | undefined }>(rows: ReadonlyArray<T>) =>
    rows.filter((choice) => choice.invited !== true);
  const pickerChoices = {
    leads: open(avalonHandOverChoices(assignees.leads, from)),
    people: open(avalonHandOverChoices(assignees.people, from)),
  };
  const choices = [...pickerChoices.people, ...pickerChoices.leads];
  const counted = props.counted !== null && "keys" in props.counted ? props.counted : null;
  const [to, setTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setProblem] = useState<string | null>(null);
  const problem =
    failed ?? (props.counted !== null && "problem" in props.counted ? props.counted.problem : null);
  const chosen = choices.find((choice) => choice.key === to) ?? null;
  const count = counted?.keys.length ?? 0;
  const give = async () => {
    if (chosen === null || counted === null || busy) return;
    setBusy(true);
    setProblem(null);
    const outcome = await handOver({
      environmentId,
      input: { orgId, from, to: chosen.principal, keys: counted.keys },
    });
    setBusy(false);
    if (!AsyncResult.isSuccess(outcome))
      return setProblem(
        avalonFailureText(squashAtomCommandFailure(outcome), AVALON_HAND_OVER.failed, undefined, m),
      );
    const moved = outcome.value.keys;
    props.onDone?.(moved.length);
    props.onClose();
    toastAvalonUndo({
      title: `${AVALON_HAND_OVER.done(moved.length, chosen.name)}${AVALON_HAND_OVER.kept(outcome.value.kept)}`,
      // Long enough to read who took how many, and undo a move of many tasks.
      timeout: 15_000,
      undo:
        moved.length === 0
          ? null
          : () =>
              handOver({
                environmentId,
                input: { orgId, from: chosen.principal, to: from, keys: moved },
              }).then((back) =>
                AsyncResult.isSuccess(back)
                  ? null
                  : avalonFailureText(
                      squashAtomCommandFailure(back),
                      AVALON_HAND_OVER.failed,
                      undefined,
                      m,
                    ),
              ),
      undone: AVALON_HAND_OVER.undone,
    });
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && props.onClose()}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            {counted === null
              ? props.fromName === null
                ? AVALON_HAND_OVER.mineAction
                : AVALON_HAND_OVER.action
              : count === 0
                ? AVALON_HAND_OVER.none(props.fromName)
                : AVALON_HAND_OVER.title(count, props.fromName)}
          </DialogTitle>
          {count === 0 ? (
            counted === null && problem === null ? (
              <DialogDescription>Counting…</DialogDescription>
            ) : null
          ) : (
            <DialogDescription>{AVALON_HAND_OVER.hint}</DialogDescription>
          )}
        </DialogHeader>
        {count === 0 ? null : (
          <DialogPanel>
            <div className="flex max-h-80 flex-col overflow-y-auto">
              <AvalonPeoplePickerList
                choices={pickerChoices}
                me={directory.names.me}
                agentLine={AVALON_PEOPLE_PICKER.agentStarts}
                several={false}
                picked={to}
                disabled={busy}
                onPick={setTo}
              />
            </div>
          </DialogPanel>
        )}
        {problem === null ? null : (
          <DialogPanel>
            <Alert variant="error">
              <AlertDescription>{problem}</AlertDescription>
            </Alert>
          </DialogPanel>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={props.onClose}>
            {count === 0 && counted !== null ? "Close" : "Cancel"}
          </Button>
          {count === 0 ? null : (
            <Button disabled={chosen === null || busy} aria-busy={busy} onClick={() => void give()}>
              {busy ? AVALON_HAND_OVER.giving : AVALON_HAND_OVER.confirm(count)}
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
