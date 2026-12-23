import { useAtomValue } from "@effect/atom-react";
import {
  KIN_CHECK_INS,
  KIN_WEEKDAYS,
  kinCheckInDraft,
  kinCheckInPipeline,
  kinCheckInName,
  kinCoveredLine,
  kinCheckInTimeHelp,
  kinCheckInProblem,
  type KinCheckInDraft,
} from "@t3tools/client-runtime/kin/kinCheckIns";
import { kinFormTyped } from "@t3tools/client-runtime/kin/kinWorkForms";
import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import type { KinCheckIn, KinCheckInsResult } from "@t3tools/contracts";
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
import { KinConfirm } from "./KinConfirm";
import { kinClient, refreshKinBriefs } from "./kinClient";
import { KinSettingsField, KinSettingsFormDialog } from "./settings/KinSettingsControls";
import type { KinWorkTarget } from "./useKinWork";

const NO_CHECK_INS = Atom.make(AsyncResult.initial<KinCheckInsResult, unknown>());

/** The owner level's check-ins as Scheduled edits them; null for anyone else, or before they load. */
export function useKinCheckIns(target: KinWorkTarget): KinCheckInsResult | null {
  const canSave = useAtomValue(kinClient.checkInSave.permissionAtom(target.environmentId));
  const checkInsAtom: Atom.Atom<AsyncResult.AsyncResult<KinCheckInsResult, unknown>> = canSave
    ? kinClient.checkIns({ environmentId: target.environmentId, input: { orgId: target.orgId } })
    : NO_CHECK_INS;
  return Option.getOrNull(AsyncResult.value(useAtomValue(checkInsAtom)));
}

/** Add a check-in from Scheduled, or change the one open there. */
export function KinCheckInEditor(
  props: KinWorkTarget & {
    readonly checkIn: KinCheckIn | null;
    readonly result: KinCheckInsResult;
    readonly onChanged: () => void;
    readonly onRemoved?: () => void;
    readonly onClose: () => void;
  },
) {
  const { environmentId, orgId } = props;
  const act = useAtomCommand(kinClient.checkInAct, { reportFailure: false });
  const save = useAtomCommand(kinClient.checkInSave, { reportFailure: false });
  const settled = (outcome: AtomCommandResult<unknown, unknown>) => {
    refreshKinBriefs(environmentId, orgId);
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
  readonly checkIn: KinCheckIn | null;
  readonly result: KinCheckInsResult;
  readonly onSave: (draft: KinCheckInDraft) => Promise<boolean>;
  readonly onRemove: (scheduleId: KinCheckIn["scheduleId"]) => Promise<boolean>;
  readonly onPipeline: (scheduleId: KinCheckIn["scheduleId"], on: boolean) => Promise<boolean>;
  readonly onClose: () => void;
}) {
  const { checkIn, result } = props;
  const m = useMessages();
  const [opened] = useState(() => kinCheckInDraft(checkIn, result.agents[0]?.agentId ?? null));
  const [draft, setDraft] = useState(opened);
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [failed, setFailed] = useState(false);
  const shownPipeline = kinCheckInPipeline(checkIn);
  const [pipeline, setPipeline] = useState(shownPipeline);
  const pipelineId = useId();
  const edit = (patch: Partial<KinCheckInDraft>) => setDraft({ ...draft, ...patch });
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
      <KinSettingsFormDialog
        title={checkIn === null ? KIN_CHECK_INS.add : KIN_CHECK_INS.edit}
        description={[
          KIN_CHECK_INS.zone(result.zone),
          checkIn === null ? null : kinCoveredLine(checkIn),
        ]
          .filter((line) => line !== null)
          .join(" ")}
        submitLabel={KIN_CHECK_INS.save}
        busy={busy}
        notReady={kinCheckInProblem(draft)}
        problem={failed ? KIN_CHECK_INS.failed : null}
        remove={
          checkIn === null ? undefined : (
            <Button
              type="button"
              variant="ghost-destructive"
              disabled={busy}
              onClick={() => setConfirmRemove(true)}
            >
              {KIN_CHECK_INS.remove}
            </Button>
          )
        }
        typed={kinFormTyped(opened, draft) || pipeline !== shownPipeline}
        onSubmit={() => void submit()}
        onClose={props.onClose}
      >
        <KinSettingsField label={KIN_CHECK_INS.name}>
          {(ids) => (
            <Input
              id={ids.control}
              value={draft.title}
              maxLength={200}
              autoComplete="off"
              onChange={(event) => edit({ title: event.target.value })}
            />
          )}
        </KinSettingsField>
        <KinSettingsField
          label={KIN_CHECK_INS.agent}
          help={checkIn === null ? undefined : KIN_CHECK_INS.agentStays}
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
        </KinSettingsField>
        <div className="flex flex-wrap items-start gap-4">
          <KinSettingsField
            label={KIN_CHECK_INS.time}
            help={kinCheckInTimeHelp(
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
          </KinSettingsField>
          <KinSettingsField label={KIN_CHECK_INS.days}>
            {(ids) => (
              <ToggleGroup
                multiple
                variant="choice"
                size="sm"
                aria-labelledby={ids.label}
                value={draft.days.map(String)}
                onValueChange={(values) => edit({ days: values.map(Number) })}
              >
                {KIN_WEEKDAYS.map(({ day, short }) => (
                  <Toggle key={day} value={String(day)}>
                    {short}
                  </Toggle>
                ))}
              </ToggleGroup>
            )}
          </KinSettingsField>
        </div>
        {pipeline === null ? null : (
          <div className="flex items-start justify-between gap-4">
            <div className="flex flex-col gap-0.5">
              <Label htmlFor={pipelineId}>{KIN_CHECK_INS.pipeline}</Label>
              <p className="text-xs text-muted-foreground">{KIN_CHECK_INS.pipelineDetail}</p>
            </div>
            <Switch
              id={pipelineId}
              checked={pipeline}
              disabled={busy}
              onCheckedChange={setPipeline}
            />
          </div>
        )}
        <KinSettingsField label={KIN_CHECK_INS.what} help={KIN_CHECK_INS.whatHelp}>
          {(ids) => (
            <Textarea
              id={ids.control}
              value={draft.what}
              maxLength={2000}
              rows={4}
              onChange={(event) => edit({ what: event.target.value })}
            />
          )}
        </KinSettingsField>
      </KinSettingsFormDialog>
      <KinConfirm
        ask={
          confirmRemove && checkIn !== null
            ? {
                title: KIN_CHECK_INS.removeTitle(kinCheckInName(checkIn)),
                detail: KIN_CHECK_INS.removeDetail,
                action: KIN_CHECK_INS.remove,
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
