import { useAtomValue } from "@effect/atom-react";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_SCHEDULED } from "@t3tools/client-runtime/avalon/avalonScheduled";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AVALON_CHECK_INS,
  AVALON_WEEKDAYS,
  avalonCheckInDraft,
  avalonCheckInPipeline,
  avalonCheckInLine,
  avalonCheckInName,
  avalonCheckInsNameAgents,
  avalonCoveredLine,
  avalonCheckInTimeHelp,
  avalonCheckInProblem,
  type AvalonCheckInDraft,
} from "@t3tools/client-runtime/avalon/avalonCheckIns";
import { avalonFormTyped } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import type {
  AvalonCheckIn,
  AvalonCheckInActInput,
  AvalonCheckInsResult,
} from "@t3tools/contracts";
import { PlusIcon } from "lucide-react";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react";
import { useId, useState } from "react";

import { useSearchableSetting } from "../components/settings/settingsSearch";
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
import { AvalonGuideLink } from "./AvalonGuideLink";
import { avalonClient, refreshAvalonBriefs } from "./avalonClient";
import {
  AvalonSettingsField,
  AvalonSettingsFormDialog,
  useAvalonSettingsSave,
} from "./settings/AvalonSettingsControls";
import {
  AvalonSettingsEmpty,
  AvalonSettingsLoadFailed,
  AvalonSettingsLoading,
  AvalonSettingsPage,
  AvalonSettingsRow,
  AvalonSettingsSection,
  AvalonSettingsStatus,
} from "./settings/AvalonSettingsLayout";
import type { AvalonWorkTarget } from "./useAvalonWork";

/** Settings → Check-ins, for the owner or a co-owner. */
export function AvalonCheckInsPage(props: AvalonWorkTarget) {
  const searchableSetting = useSearchableSetting();
  const query = { environmentId: props.environmentId, input: { orgId: props.orgId } };
  const result = useAtomValue(avalonClient.checkIns(query));
  const refresh = () => refreshAvalonBriefs(props.environmentId, props.orgId);
  const canRead = useAtomValue(avalonClient.checkInSave.permissionAtom(props.environmentId));
  const act = useAtomCommand(avalonClient.checkInAct, { reportFailure: false });
  const save = useAtomCommand(avalonClient.checkInSave, { reportFailure: false });
  const saving = useAvalonSettingsSave();
  const [editing, setEditing] = useState<AvalonCheckIn["scheduleId"] | "new" | null>(null);
  // Run now from the press until the host answers, then what the check-in read says.
  const [starting, setStarting] = useState<AvalonCheckIn["scheduleId"] | null>(null);
  const [refused, setRefused] = useState<{
    readonly scheduleId: AvalonCheckIn["scheduleId"];
    readonly text: string;
  } | null>(null);
  const m = useMessages();
  const value = Option.getOrNull(AsyncResult.value(result));
  // A teammate's read is refused, so there is nothing to show them.
  if (!canRead) return null;

  const run = async (
    scheduleId: AvalonCheckIn["scheduleId"],
    action: AvalonCheckInActInput["action"],
  ) => {
    const ok = await saving.run(scheduleId, AVALON_CHECK_INS.failed, () =>
      act({ ...query, input: { orgId: props.orgId, scheduleId, action } }),
    );
    refresh();
    return ok;
  };
  const runNow = async (checkIn: AvalonCheckIn): Promise<string | null> => {
    if (!checkIn.on || checkIn.runNowPending || starting !== null) return null;
    setStarting(checkIn.scheduleId);
    setRefused(null);
    const outcome = await act({
      ...query,
      input: { orgId: props.orgId, scheduleId: checkIn.scheduleId, action: "run_now" },
    });
    setStarting(null);
    let problem: string | null = null;
    if (!AsyncResult.isSuccess(outcome)) {
      problem = avalonFailureText(
        squashAtomCommandFailure(outcome),
        AVALON_CHECK_INS.failed,
        undefined,
        m,
      );
      setRefused({ scheduleId: checkIn.scheduleId, text: problem });
    }
    refresh();
    return problem;
  };
  const canAdd = value !== null && value.agents.length > 0;
  const editingCheckIn =
    editing === null || editing === "new"
      ? null
      : (value?.checkIns.find((one) => one.scheduleId === editing) ?? null);

  return (
    <AvalonSettingsPage
      purpose={
        <>
          {value === null
            ? AVALON_CHECK_INS.detail
            : `${AVALON_CHECK_INS.detail} ${AVALON_CHECK_INS.zone(value.zone)}`}{" "}
          <AvalonGuideLink context="check-ins" />
        </>
      }
      action={
        canAdd ? (
          <Button size="sm" variant="outline" onClick={() => setEditing("new")}>
            <PlusIcon />
            {AVALON_CHECK_INS.add}
          </Button>
        ) : undefined
      }
    >
      <AvalonSettingsSection
        searchId={searchableSetting("avalon-check-ins").id}
        problem={editing === null ? saving.problem : null}
      >
        {value === null ? (
          AsyncResult.isFailure(result) ? (
            <AvalonSettingsLoadFailed onRetry={refresh}>
              {AVALON_CHECK_INS.unreadable}
            </AvalonSettingsLoadFailed>
          ) : (
            <AvalonSettingsLoading rows={4} />
          )
        ) : value.checkIns.length === 0 ? (
          <AvalonSettingsEmpty>{AVALON_CHECK_INS.empty}</AvalonSettingsEmpty>
        ) : (
          value.checkIns.map((checkIn) => (
            <AvalonSettingsRow
              key={checkIn.scheduleId}
              title={avalonCheckInName(checkIn)}
              detail={
                refused?.scheduleId === checkIn.scheduleId ? (
                  <span role="alert" className="text-destructive-foreground">
                    {refused.text}
                  </span>
                ) : (
                  avalonCheckInLine(checkIn, avalonCheckInsNameAgents(value.checkIns), undefined, m)
                )
              }
              openLabel={`${AVALON_CHECK_INS.edit}: ${avalonCheckInName(checkIn)}`}
              onOpen={() => setEditing(checkIn.scheduleId)}
              status={
                checkIn.runNowPending || starting === checkIn.scheduleId ? (
                  <AvalonSettingsStatus tone="quiet">
                    {m(AVALON_SCHEDULED.starting)}
                  </AvalonSettingsStatus>
                ) : checkIn.on && avalonCoveredLine(checkIn) !== null ? (
                  <AvalonSettingsStatus tone="quiet">
                    {AVALON_CHECK_INS.coveredToday}
                  </AvalonSettingsStatus>
                ) : null
              }
              control={
                <Switch
                  aria-label={`${checkIn.on ? AVALON_CHECK_INS.turnOff : AVALON_CHECK_INS.turnOn}: ${avalonCheckInName(checkIn)}`}
                  checked={checkIn.on}
                  disabled={saving.busy !== null}
                  onCheckedChange={(on) =>
                    void run(checkIn.scheduleId, on ? "turn_on" : "turn_off")
                  }
                />
              }
            />
          ))
        )}
      </AvalonSettingsSection>
      {editing === null ||
      value === null ||
      (editing !== "new" && editingCheckIn === null) ? null : (
        <CheckInDialog
          checkIn={editing === "new" ? null : editingCheckIn}
          result={value}
          starting={editingCheckIn !== null && starting === editingCheckIn.scheduleId}
          onRunNow={runNow}
          onSave={async (draft) => {
            if (draft.agentId === null) return false;
            const outcome = await save({
              ...query,
              input: {
                orgId: props.orgId,
                ...(draft.scheduleId === undefined ? {} : { scheduleId: draft.scheduleId }),
                agentId: draft.agentId,
                title: draft.title.trim(),
                what: draft.what.trim(),
                at: draft.at,
                days: draft.days,
              },
            });
            refresh();
            return AsyncResult.isSuccess(outcome);
          }}
          onRemove={(scheduleId) => run(scheduleId, "remove")}
          onPipeline={(scheduleId, on) => run(scheduleId, on ? "numbers_on" : "numbers_off")}
          onClose={() => setEditing(null)}
        />
      )}
    </AvalonSettingsPage>
  );
}

/**
 * Add a check-in, or change one's name, words, time and days; its agent stays. Everything in it,
 * the weekly brief's pipeline switch too, saves on Save. Run now sits in the footer alongside
 * Remove, running the saved check-in.
 */
export function CheckInDialog(props: {
  readonly checkIn: AvalonCheckIn | null;
  readonly result: AvalonCheckInsResult;
  readonly starting?: boolean;
  readonly onRunNow?: (checkIn: AvalonCheckIn) => Promise<string | null>;
  readonly onSave: (draft: AvalonCheckInDraft) => Promise<boolean>;
  readonly onRemove: (scheduleId: AvalonCheckIn["scheduleId"]) => Promise<boolean>;
  readonly onPipeline: (scheduleId: AvalonCheckIn["scheduleId"], on: boolean) => Promise<boolean>;
  readonly onClose: () => void;
}) {
  const { checkIn, result } = props;
  const gt = useGT();
  const m = useMessages();
  const [opened] = useState(() => avalonCheckInDraft(checkIn, result.agents[0]?.agentId ?? null));
  const [draft, setDraft] = useState(opened);
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [failed, setFailed] = useState(false);
  const [runProblem, setRunProblem] = useState<string | null>(null);
  const shownPipeline = avalonCheckInPipeline(checkIn);
  const [pipeline, setPipeline] = useState(shownPipeline);
  const pipelineId = useId();
  const isStarting = checkIn !== null && (checkIn.runNowPending || props.starting === true);
  const edit = (patch: Partial<AvalonCheckInDraft>) => setDraft({ ...draft, ...patch });
  const agentName = (agentId: string | null) =>
    result.agents.find((agent) => agent.agentId === agentId)?.name ?? checkIn?.agentName ?? "";
  const finish = async (work: () => Promise<boolean>) => {
    setBusy(true);
    setFailed(false);
    setRunProblem(null);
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
        problem={runProblem ?? (failed ? AVALON_CHECK_INS.failed : null)}
        remove={
          checkIn === null ? undefined : (
            <Button
              type="button"
              variant="ghost-destructive"
              disabled={busy || isStarting}
              onClick={() => setConfirmRemove(true)}
            >
              {AVALON_CHECK_INS.remove}
            </Button>
          )
        }
        secondary={
          checkIn === null || props.onRunNow === undefined ? undefined : (
            <Button
              type="button"
              variant="outline"
              disabled={!checkIn.on || busy || isStarting}
              aria-busy={isStarting}
              title={checkIn.on ? undefined : gt`Turn it on to run it now`}
              onClick={() => {
                if (!checkIn.on || busy || isStarting || props.onRunNow === undefined) return;
                setRunProblem(null);
                setFailed(false);
                void props.onRunNow(checkIn).then((problem) => {
                  if (problem === null) props.onClose();
                  else setRunProblem(problem);
                });
              }}
            >
              {isStarting ? m(AVALON_SCHEDULED.starting) : AVALON_CHECK_INS.runNow}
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
