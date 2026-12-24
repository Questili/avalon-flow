import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_CHECK_INS,
  AVALON_WEEKDAYS,
  avalonCheckInDraft,
  avalonCheckInPipeline,
  avalonCheckInName,
  avalonCoveredLine,
  avalonCheckInTimeHelp,
  avalonCheckInProblem,
  type AvalonCheckInDraft,
} from "@t3tools/client-runtime/avalon/avalonCheckIns";
import { avalonFormTyped } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import type { AvalonCheckIn, AvalonCheckInsResult } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useMessages } from "gt-react";
import { useId, useState } from "react";

import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Switch } from "../components/ui/switch";
import { Textarea } from "../components/ui/textarea";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { useAtomCommand } from "../state/use-atom-command";
import { AvalonConfirm } from "./AvalonConfirm";
import { avalonClient, refreshAvalonBriefs } from "./avalonClient";
import { AvalonSettingsField, AvalonSettingsFormDialog } from "./settings/AvalonSettingsControls";
import type { AvalonWorkTarget } from "./useAvalonWork";

const NO_CHECK_INS = Atom.make(AsyncResult.initial<AvalonCheckInsResult, unknown>());

/** The owner level's check-ins as Scheduled edits them; null for anyone else, or before they load. */
export function useAvalonCheckIns(target: AvalonWorkTarget): AvalonCheckInsResult | null {
  const canSave = useAtomValue(avalonClient.checkInSave.permissionAtom(target.environmentId));
  const checkInsAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonCheckInsResult, unknown>> = canSave
    ? avalonClient.checkIns({ environmentId: target.environmentId, input: { orgId: target.orgId } })
    : NO_CHECK_INS;
  return Option.getOrNull(AsyncResult.value(useAtomValue(checkInsAtom)));
}

/** Add a check-in from Scheduled, or change the one open there. */
export function AvalonCheckInEditor(
  props: AvalonWorkTarget & {
    readonly checkIn: AvalonCheckIn | null;
    readonly result: AvalonCheckInsResult;
    readonly onChanged: () => void;
    readonly onRemoved?: () => void;
    readonly onClose: () => void;
  },
) {
  const { environmentId, orgId } = props;
  const act = useAtomCommand(avalonClient.checkInAct, { reportFailure: false });
  const save = useAtomCommand(avalonClient.checkInSave, { reportFailure: false });
  const settled = (outcome: AtomCommandResult<unknown, unknown>) => {
    refreshAvalonBriefs(environmentId, orgId);
    props.onChanged();
    return AsyncResult.isSuccess(outcome);
  };
  return (
    <CheckInDialog
      checkIn={props.checkIn}
      result={props.result}
      onSave={async (draft) => {
        if (draft.agentId === null) return false;
        return settled(
          await save({
            environmentId,
            input: {
              orgId,
              ...(draft.scheduleId === undefined ? {} : { scheduleId: draft.scheduleId }),
              agentId: draft.agentId,
              title: draft.title.trim(),
              what: draft.what.trim(),
              at: draft.at,
              days: draft.days,
            },
          }),
        );
      }}
      onRemove={async (scheduleId) => {
        const removed = settled(
          await act({ environmentId, input: { orgId, scheduleId, action: "remove" } }),
        );
        if (removed) props.onRemoved?.();
        return removed;
      }}
      onPipeline={async (scheduleId, on) =>
        settled(
          await act({
            environmentId,
            input: { orgId, scheduleId, action: on ? "numbers_on" : "numbers_off" },
          }),
        )
      }
      onClose={props.onClose}
    />
  );
}

/**
 * Add a check-in, or change one's name, words, time and days; its agent stays. Everything in it,
 * the weekly brief's pipeline switch too, saves on Save.
 */
export function CheckInDialog(props: {
  readonly checkIn: AvalonCheckIn | null;
  readonly result: AvalonCheckInsResult;
  readonly onSave: (draft: AvalonCheckInDraft) => Promise<boolean>;
  readonly onRemove: (scheduleId: AvalonCheckIn["scheduleId"]) => Promise<boolean>;
  readonly onPipeline: (scheduleId: AvalonCheckIn["scheduleId"], on: boolean) => Promise<boolean>;
  readonly onClose: () => void;
}) {
  const { checkIn, result } = props;
  const m = useMessages();
  const [opened] = useState(() => avalonCheckInDraft(checkIn, result.agents[0]?.agentId ?? null));
  const [draft, setDraft] = useState(opened);
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [failed, setFailed] = useState(false);
  const shownPipeline = avalonCheckInPipeline(checkIn);
  const [pipeline, setPipeline] = useState(shownPipeline);
  const pipelineId = useId();
  const edit = (patch: Partial<AvalonCheckInDraft>) => setDraft({ ...draft, ...patch });
  const agentName = (agentId: string | null) =>
    result.agents.find((agent) => agent.agentId === agentId)?.name ?? checkIn?.agentName ?? "";
  const finish = async (work: () => Promise<boolean>) => {
    setBusy(true);
    setFailed(false);
    const ok = await work();
    setBusy(false);
    if (ok) props.onClose();
    else setFailed(true);
  };
  const submit = () =>
    finish(async () => {
      if (!(await props.onSave(draft))) return false;
      if (checkIn === null || pipeline === null || pipeline === shownPipeline) return true;
      return props.onPipeline(checkIn.scheduleId, pipeline);
    });
  return (
    <>
      <AvalonSettingsFormDialog
        title={checkIn === null ? AVALON_CHECK_INS.add : AVALON_CHECK_INS.edit}
        description={[
          AVALON_CHECK_INS.zone(result.zone),
          checkIn === null ? null : avalonCoveredLine(checkIn),
        ]
          .filter((line) => line !== null)
          .join(" ")}
        submitLabel={AVALON_CHECK_INS.save}
        busy={busy}
        notReady={avalonCheckInProblem(draft)}
        problem={failed ? AVALON_CHECK_INS.failed : null}
        remove={
          checkIn === null ? undefined : (
            <Button
              type="button"
              variant="ghost-destructive"
              disabled={busy}
              onClick={() => setConfirmRemove(true)}
            >
              {AVALON_CHECK_INS.remove}
            </Button>
          )
        }
        typed={avalonFormTyped(opened, draft) || pipeline !== shownPipeline}
        onSubmit={() => void submit()}
        onClose={props.onClose}
      >
        <AvalonSettingsField label={AVALON_CHECK_INS.name}>
          {(ids) => (
            <Input
              id={ids.control}
              value={draft.title}
              maxLength={200}
              autoComplete="off"
              onChange={(event) => edit({ title: event.target.value })}
            />
          )}
        </AvalonSettingsField>
        <AvalonSettingsField
          label={AVALON_CHECK_INS.agent}
          help={checkIn === null ? undefined : AVALON_CHECK_INS.agentStays}
        >
          {(ids) => (
            <Select
              value={draft.agentId ?? ""}
              disabled={checkIn !== null}
              onValueChange={(value) => {
                const agent = result.agents.find((each) => each.agentId === value);
                if (agent !== undefined) edit({ agentId: agent.agentId });
              }}
            >
              <SelectTrigger id={ids.control} className="w-full min-w-0">
                <SelectValue>{agentName(draft.agentId)}</SelectValue>
              </SelectTrigger>
              <SelectPopup alignItemWithTrigger={false}>
                {result.agents.map((agent) => (
                  <SelectItem key={agent.agentId} value={agent.agentId}>
                    {agent.name}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          )}
        </AvalonSettingsField>
        <div className="flex flex-wrap items-start gap-4">
          <AvalonSettingsField
            label={AVALON_CHECK_INS.time}
            help={avalonCheckInTimeHelp(
              { ...draft, around: checkIn === null || checkIn.around },
              checkIn === null ? null : checkIn.on ? checkIn.at : draft.at,
              result.zone,
              undefined,
              m,
            )}
          >
            {(ids) => (
              <Input
                type="time"
                id={ids.control}
                nativeInput
                className="w-32"
                value={draft.at}
                onChange={(event) => edit({ at: event.target.value })}
              />
            )}
          </AvalonSettingsField>
          <AvalonSettingsField label={AVALON_CHECK_INS.days}>
            {(ids) => (
              <ToggleGroup
                multiple
                variant="choice"
                size="sm"
                aria-labelledby={ids.label}
                value={draft.days.map(String)}
                onValueChange={(values) => edit({ days: values.map(Number) })}
              >
                {AVALON_WEEKDAYS.map(({ day, short }) => (
                  <Toggle key={day} value={String(day)}>
                    {short}
                  </Toggle>
                ))}
              </ToggleGroup>
            )}
          </AvalonSettingsField>
        </div>
        {pipeline === null ? null : (
          <div className="flex items-start justify-between gap-4">
            <div className="flex flex-col gap-0.5">
              <Label htmlFor={pipelineId}>{AVALON_CHECK_INS.pipeline}</Label>
              <p className="text-xs text-muted-foreground">{AVALON_CHECK_INS.pipelineDetail}</p>
            </div>
            <Switch
              id={pipelineId}
              checked={pipeline}
              disabled={busy}
              onCheckedChange={setPipeline}
            />
          </div>
        )}
        <AvalonSettingsField label={AVALON_CHECK_INS.what} help={AVALON_CHECK_INS.whatHelp}>
          {(ids) => (
            <Textarea
              id={ids.control}
              value={draft.what}
              maxLength={2000}
              rows={4}
              onChange={(event) => edit({ what: event.target.value })}
            />
          )}
        </AvalonSettingsField>
      </AvalonSettingsFormDialog>
      <AvalonConfirm
        ask={
          confirmRemove && checkIn !== null
            ? {
                title: AVALON_CHECK_INS.removeTitle(avalonCheckInName(checkIn)),
                detail: AVALON_CHECK_INS.removeDetail,
                action: AVALON_CHECK_INS.remove,
                destructive: true,
              }
            : null
        }
        onConfirm={() => {
          if (checkIn !== null) void finish(() => props.onRemove(checkIn.scheduleId));
        }}
        onClose={() => setConfirmRemove(false)}
      />
    </>
  );
}
