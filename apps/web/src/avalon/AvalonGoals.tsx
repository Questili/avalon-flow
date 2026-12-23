import { avalonGoalPreview } from "@t3tools/client-runtime/avalon/avalonMoneyForms";
import { useMessages } from "gt-react";
import { avalonNow } from "@t3tools/client-runtime/avalon/avalonNow";
import {
  AVALON_GOALS,
  avalonGoalDraft,
  avalonGoalView,
  avalonGoalsSummary,
  type AvalonGoalDraft,
} from "@t3tools/client-runtime/avalon/avalonAttention";
import { AVALON_PINS_COPY, avalonGoalPinnable } from "@t3tools/client-runtime/avalon/avalonPins";
import { avalonFormTyped } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import {
  type EnvironmentId,
  AVALON_GOAL_MEASURES,
  type AvalonGoal,
  type AvalonGoalMeasure,
  type AvalonOrgId,
} from "@t3tools/contracts";
import { PinIcon, PlusIcon } from "lucide-react";
import { useId, useState } from "react";

import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { cn, randomUUID } from "../lib/utils";
import { AvalonCountryFirstField } from "./AvalonCountryFirst";
import { AvalonPinToChatDialog } from "./AvalonPinToChatDialog";
import { Field, FormShell } from "./AvalonWorkForms";
import { AvalonWorkSection } from "./AvalonWorkParts";
import { useNowMinuteMs } from "./useAvalonClock";
import { useAvalonHomeCurrency } from "./useAvalonMoney";
import { useAvalonGoals } from "./useAvalonAttention";
import { useAvalonPinActions } from "./useAvalonPins";
import type { AvalonWorkTarget } from "./useAvalonWork";

type Goals = ReturnType<typeof useAvalonGoals>;

/** A goal's bar: how far it has got, with a tick where the straight line to its date is today. */
function GoalBar(props: {
  readonly progress: number;
  readonly pace: number;
  readonly behind: boolean;
}) {
  return (
    <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
      <div
        className={cn(
          "absolute inset-y-0 start-0 rounded-full",
          props.behind ? "bg-warning" : "bg-primary",
        )}
        style={{ width: `${props.progress * 100}%` }}
      />
      {props.pace > 0 && props.pace < 1 ? (
        <div
          className="absolute inset-y-0 w-0.5 bg-foreground/50"
          style={{ insetInlineStart: `${props.pace * 100}%` }}
        />
      ) : null}
    </div>
  );
}

/** The company's goals, one folded line in Money that opens to each against its line. */
export function AvalonGoals(props: AvalonWorkTarget & { readonly goals?: Goals }) {
  const m = useMessages();
  const own = useAvalonGoals(props, { enabled: props.goals === undefined });
  const goals = props.goals ?? own;
  const pinActions = useAvalonPinActions({
    environmentId: props.environmentId,
    orgId: props.orgId,
  });
  const now = new Date(useNowMinuteMs());
  const [editing, setEditing] = useState<AvalonGoal | "new" | null>(null);
  const [pinning, setPinning] = useState<AvalonGoal | null>(null);
  if (goals.state._tag !== "ready") return null;
  const list = goals.state.value.goals;
  if (list.length === 0 && !goals.canSave) return null;
  const sheet =
    editing === null ? null : (
      <AvalonGoalSheet
        environmentId={props.environmentId}
        orgId={props.orgId}
        goal={editing === "new" ? null : editing}
        goals={goals}
        onClose={() => setEditing(null)}
      />
    );
  // With none yet, only the way to set the first one.
  if (list.length === 0)
    return (
      <AvalonWorkSection
        title={m(AVALON_GOALS.title)}
        action={
          <Button size="xs" variant="ghost" onClick={() => setEditing("new")}>
            <PlusIcon />
            {AVALON_GOALS.add}
          </Button>
        }
      >
        {sheet}
      </AvalonWorkSection>
    );
  return (
    <AvalonWorkSection
      title={m(AVALON_GOALS.title)}
      fold={{ summary: avalonGoalsSummary(list.map((goal) => avalonGoalView(goal, now))) }}
      action={
        goals.canSave ? (
          <Button size="xs" variant="ghost" onClick={() => setEditing("new")}>
            <PlusIcon />
            {AVALON_GOALS.add}
          </Button>
        ) : undefined
      }
    >
      <ul className="flex flex-col gap-1">
        {list.map((goal) => {
          const view = avalonGoalView(goal, now);
          const canPinGoal = pinActions.canPin && avalonGoalPinnable(goal);
          const body = (
            <>
              <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <span className="truncate text-sm text-foreground">{view.title}</span>
                <span className="min-w-0 break-words text-xs text-muted-foreground tabular-nums">
                  {view.figure}
                </span>
              </span>
              <GoalBar
                progress={view.progress}
                pace={view.pace}
                behind={view.status === "behind"}
              />
              <span
                className={cn(
                  "text-xs",
                  view.status === "behind" ? "text-warning-foreground" : "text-muted-foreground",
                )}
              >
                {[
                  view.status === "behind"
                    ? AVALON_GOALS.behind
                    : view.status === "reached"
                      ? m(AVALON_GOALS.reachedLabel)
                      : null,
                  view.detail || null,
                ]
                  .filter((part) => part !== null)
                  .join(" · ")}
              </span>
              {view.notCounted === null ? null : (
                <span className="text-xs text-muted-foreground">{view.notCounted}</span>
              )}
              {view.about === null ? null : (
                <span className="text-xs text-muted-foreground">{view.about}</span>
              )}
            </>
          );
          return (
            <li key={goal.key} className="flex flex-col gap-1">
              {goals.canSave ? (
                <button
                  type="button"
                  onClick={() => setEditing(goal)}
                  className="flex w-full flex-col gap-1.5 rounded-md px-2 py-2 text-start outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
                >
                  {body}
                </button>
              ) : (
                <div className="flex flex-col gap-1.5 px-2 py-2">{body}</div>
              )}
              {canPinGoal ? (
                <div className="px-2">
                  <Button size="xs" variant="ghost" onClick={() => setPinning(goal)}>
                    <PinIcon />
                    {AVALON_PINS_COPY.pinToChat}
                  </Button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {sheet}
      {pinning === null ? null : (
        <AvalonPinToChatDialog
          open
          onOpenChange={(open) => {
            if (!open) setPinning(null);
          }}
          environmentId={props.environmentId}
          orgId={props.orgId}
          recordKey={pinning.key}
          recordTitle={pinning.title}
        />
      )}
    </AvalonWorkSection>
  );
}

/** Add or change a goal: what it measures, its target and its dates. */
export function AvalonGoalSheet(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly goal: AvalonGoal | null;
  readonly goals: Goals;
  readonly onClose: () => void;
}) {
  const { goal } = props;
  const [requestId] = useState(randomUUID);
  const [initial] = useState<AvalonGoalDraft>(() => avalonGoalDraft(goal, avalonNow()));
  const [draft, setDraft] = useState<AvalonGoalDraft>(initial);
  const [saving, setSaving] = useState(false);
  const [pinning, setPinning] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const pinActions = useAvalonPinActions({
    environmentId: props.environmentId,
    orgId: props.orgId,
  });
  const canPinHere = goal !== null && avalonGoalPinnable(goal) && pinActions.canPin;
  const ids = {
    name: useId(),
    measure: useId(),
    target: useId(),
    current: useId(),
    unit: useId(),
    starts: useId(),
    due: useId(),
  };
  const edit = (patch: Partial<AvalonGoalDraft>) => setDraft({ ...draft, ...patch });
  const manual = draft.measure === "manual";
  const preview = avalonGoalPreview(draft, useAvalonHomeCurrency(props), useMessages());
  const canSave =
    draft.title.trim() !== "" &&
    draft.target.trim() !== "" &&
    draft.startsOn !== "" &&
    draft.dueOn !== "";
  const send = async (state?: "done" | "dropped", leave?: () => void) => {
    if (saving || !canSave) return;
    setSaving(true);
    setProblem(null);
    const current = Number(draft.current);
    const failed = await props.goals.save({
      ...(goal === null ? {} : { key: goal.key, rev: goal.rev }),
      title: draft.title.trim(),
      measure: draft.measure,
      target: draft.target.trim(),
      ...(manual && draft.current.trim() !== "" && Number.isFinite(current) ? { current } : {}),
      ...(manual ? { unit: draft.unit.trim() === "" ? null : draft.unit.trim() } : {}),
      startsOn: draft.startsOn,
      dueOn: draft.dueOn,
      ...(state === undefined ? {} : { state }),
      clientRequestId: requestId,
    });
    setSaving(false);
    if (failed !== null) return setProblem(failed);
    leave?.();
    props.onClose();
  };
  return (
    <FormShell
      title={goal === null ? AVALON_GOALS.add : AVALON_GOALS.edit}
      submit={AVALON_GOALS.save}
      saving={saving}
      canSave={canSave}
      problem={problem === null ? null : { kind: "failed", text: problem }}
      onOpenExisting={() => undefined}
      onSave={(leave) => void send(undefined, leave)}
      onClose={props.onClose}
      typed={avalonFormTyped(initial, draft)}
      aside={
        goal === null ? undefined : (
          <div className="flex flex-wrap gap-1">
            {canPinHere ? (
              <Button
                type="button"
                variant="ghost"
                disabled={saving}
                onClick={() => setPinning(true)}
              >
                <PinIcon />
                {AVALON_PINS_COPY.pinToChat}
              </Button>
            ) : null}
            {goal.state === "open" ? (
              <Button
                type="button"
                variant="ghost"
                disabled={saving}
                onClick={() => void send("done")}
              >
                {AVALON_GOALS.reached}
              </Button>
            ) : null}
            <Button
              type="button"
              variant="destructive-outline"
              disabled={saving}
              onClick={() => void send("dropped")}
            >
              {AVALON_GOALS.remove}
            </Button>
          </div>
        )
      }
    >
      <Field id={ids.name} label={AVALON_GOALS.name}>
        <Input
          id={ids.name}
          value={draft.title}
          maxLength={200}
          autoComplete="off"
          autoFocus
          onChange={(event) => edit({ title: event.target.value })}
        />
      </Field>
      <Field id={ids.measure} label={AVALON_GOALS.measure}>
        <Select
          value={draft.measure}
          onValueChange={(value) => edit({ measure: value as AvalonGoalMeasure })}
        >
          <SelectTrigger id={ids.measure} className="w-full min-w-0">
            <SelectValue>{AVALON_GOALS.measures[draft.measure]}</SelectValue>
          </SelectTrigger>
          <SelectPopup alignItemWithTrigger={false}>
            {AVALON_GOAL_MEASURES.map((measure) => (
              <SelectItem key={measure} value={measure}>
                {AVALON_GOALS.measures[measure]}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <AvalonCountryFirstField
          environmentId={props.environmentId}
          label={AVALON_GOALS.target}
          money={draft.measure === "revenue_received"}
        >
          <Field id={ids.target} label={AVALON_GOALS.target}>
            <Input
              id={ids.target}
              value={draft.target}
              maxLength={60}
              autoComplete="off"
              onChange={(event) => edit({ target: event.target.value })}
            />
          </Field>
        </AvalonCountryFirstField>
        {manual ? (
          <Field id={ids.current} label={AVALON_GOALS.current}>
            <Input
              id={ids.current}
              value={draft.current}
              inputMode="decimal"
              autoComplete="off"
              onChange={(event) => edit({ current: event.target.value })}
            />
          </Field>
        ) : null}
      </div>
      {manual ? (
        <Field id={ids.unit} label={AVALON_GOALS.unit}>
          <Input
            id={ids.unit}
            value={draft.unit}
            maxLength={40}
            placeholder={AVALON_GOALS.unitPlaceholder}
            autoComplete="off"
            onChange={(event) => edit({ unit: event.target.value })}
          />
        </Field>
      ) : null}
      {preview === null ? null : (
        <p className="break-words text-sm text-muted-foreground">{preview}</p>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Field id={ids.starts} label={AVALON_GOALS.startsOn}>
          <Input
            id={ids.starts}
            type="date"
            value={draft.startsOn}
            onChange={(event) => edit({ startsOn: event.target.value })}
          />
        </Field>
        <Field id={ids.due} label={AVALON_GOALS.dueOn}>
          <Input
            id={ids.due}
            type="date"
            value={draft.dueOn}
            onChange={(event) => edit({ dueOn: event.target.value })}
          />
        </Field>
      </div>
      {pinning && goal !== null ? (
        <AvalonPinToChatDialog
          open={pinning}
          onOpenChange={setPinning}
          environmentId={props.environmentId}
          orgId={props.orgId}
          recordKey={goal.key}
          recordTitle={goal.title}
        />
      ) : null}
    </FormShell>
  );
}
