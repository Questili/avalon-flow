import { useGT, useMessages } from "gt-react";
import { avalonFailure } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_DEALS,
  AVALON_DEAL_QUIET,
  AVALON_DEAL_STAGES,
  AVALON_DEAL_STAGES_SETTINGS,
  avalonDealQuietChoices,
  avalonDealStagesAfter,
  avalonDealStagesProblem,
  type AvalonDealStageChange,
} from "@t3tools/client-runtime/avalon/avalonDeals";
import type { AvalonDealStage, AvalonDealStagesResult } from "@t3tools/contracts";
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, TrophyIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { useSearchableSetting } from "../components/settings/settingsSearch";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { AvalonConfirm } from "./AvalonConfirm";
import {
  AvalonSettingsChoice,
  AvalonSettingsField,
  AvalonSettingsFormDialog,
} from "./settings/AvalonSettingsControls";
import {
  AvalonSettingsLoadFailed,
  AvalonSettingsLoading,
  AvalonSettingsPage,
  AvalonSettingsRow,
  AvalonSettingsSection,
} from "./settings/AvalonSettingsLayout";
import { AvalonSectionInactive } from "./settings/AvalonSectionSwitch";
import {
  useAvalonDealQuietDaysSet,
  useAvalonDealStages,
  useAvalonDealStagesSet,
} from "./useAvalonDeals";
import { useAvalonSectionNamed } from "./useAvalonShell";
import type { AvalonWorkTarget } from "./useAvalonWork";

export function AvalonDealStagesSettings(props: AvalonWorkTarget) {
  const gt = useGT();
  const m = useMessages();
  const { state, refresh } = useAvalonDealStages(props);
  const searchableSetting = useSearchableSetting();
  const searchId = searchableSetting("avalon-deals").id;
  if (state._tag !== "ready")
    return (
      <AvalonSettingsPage>
        <AvalonSectionInactive environmentId={props.environmentId} id="deals">
          <AvalonSettingsSection title={gt`Pipeline stages`} searchId={searchId}>
            {state._tag === "loading" ? (
              <AvalonSettingsLoading rows={4} />
            ) : (
              <AvalonSettingsLoadFailed onRetry={refresh}>
                {
                  avalonFailure(
                    state._tag === "failed" ? state.cause : null,
                    `${AVALON_DEALS.stagesFailed}.`,
                    undefined,
                    m,
                  ).text
                }
              </AvalonSettingsLoadFailed>
            )}
          </AvalonSettingsSection>
        </AvalonSectionInactive>
      </AvalonSettingsPage>
    );
  return <Stages {...props} held={state.value} searchId={searchId} />;
}

type Editing =
  | { readonly _tag: "add" }
  | { readonly _tag: "edit"; readonly stage: AvalonDealStage };

function Stages(
  props: AvalonWorkTarget & { readonly held: AvalonDealStagesResult; readonly searchId: string },
) {
  const gt = useGT();
  const { held } = props;
  const named = useAvalonSectionNamed(props.environmentId);
  const [editing, setEditing] = useState<Editing | null>(null);
  const editable = held.can || held.editStages === true;
  const canAdd = editable && held.stages.length < 12;
  return (
    <AvalonSettingsPage
      purpose={editable ? AVALON_DEAL_STAGES.detail : AVALON_DEAL_STAGES_SETTINGS.purposeReadOnly}
    >
      <AvalonSectionInactive environmentId={props.environmentId} id="deals">
        <AvalonSettingsSection
          title={gt`Pipeline stages`}
          searchId={props.searchId}
          action={
            canAdd ? (
              <Button size="xs" variant="outline" onClick={() => setEditing({ _tag: "add" })}>
                <PlusIcon />
                {AVALON_DEAL_STAGES_SETTINGS.add}
              </Button>
            ) : undefined
          }
        >
          {held.stages.map((stage) => {
            const open = held.open[stage.id] ?? 0;
            return (
              <AvalonSettingsRow
                key={stage.id}
                title={stage.name}
                detail={open === 0 ? undefined : AVALON_DEAL_STAGES.openDeals(open)}
                {...(editable
                  ? {
                      openLabel: `${AVALON_DEAL_STAGES_SETTINGS.edit}: ${stage.name}`,
                      onOpen: () => setEditing({ _tag: "edit", stage }),
                    }
                  : {})}
              />
            );
          })}
        </AvalonSettingsSection>
        <AvalonSettingsSection title={AVALON_DEAL_STAGES.ends}>
          <AvalonSettingsRow
            leading={<TrophyIcon aria-hidden className="size-4 text-success-foreground" />}
            title="Won"
            wrap
            detail={named(AVALON_DEAL_STAGES_SETTINGS.wonDetail)}
          />
          <AvalonSettingsRow
            leading={<XIcon aria-hidden className="size-4 text-destructive-foreground" />}
            title="Lost"
            wrap
            detail={AVALON_DEAL_STAGES_SETTINGS.lostDetail}
          />
        </AvalonSettingsSection>
        <QuietDays {...props} />
      </AvalonSectionInactive>
      {editing === null ? null : (
        <StageDialog
          {...props}
          stage={editing._tag === "edit" ? editing.stage : null}
          onClose={() => setEditing(null)}
        />
      )}
    </AvalonSettingsPage>
  );
}

/** Add a stage, or rename, move or remove one; each saves the whole list on its own button. */
function StageDialog(
  props: AvalonWorkTarget & {
    readonly held: AvalonDealStagesResult;
    readonly stage: AvalonDealStage | null;
    readonly onClose: () => void;
  },
) {
  const { held, stage } = props;
  const save = useAvalonDealStagesSet(props);
  const [name, setName] = useState(stage?.name ?? "");
  const [opened] = useState(() =>
    stage === null ? held.stages.length : held.stages.findIndex((each) => each.id === stage.id),
  );
  const [place, setPlace] = useState(opened);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const open = stage === null ? 0 : (held.open[stage.id] ?? 0);
  const others = held.stages.filter((each) => each.id !== stage?.id);
  // Where a removed stage's open deals go; nothing is stranded.
  const [moveTo, setMoveTo] = useState<string | null>(others[0]?.id ?? null);
  const change: AvalonDealStageChange =
    stage === null ? { _tag: "add", name } : { _tag: "edit", id: stage.id, name, place };
  const after = avalonDealStagesAfter(held, change);
  const unchanged =
    stage !== null &&
    after.stages.every((each, index) => {
      const was = held.stages[index];
      return was !== undefined && each.id === was.id && each.name === was.name;
    });
  const send = async (sent: AvalonDealStageChange) => {
    setBusy(true);
    setProblem(null);
    const outcome = await save(avalonDealStagesAfter(held, sent));
    setBusy(false);
    if (outcome.ok) props.onClose();
    else setProblem(outcome.problem);
  };
  return (
    <>
      <AvalonSettingsFormDialog
        title={stage === null ? AVALON_DEAL_STAGES_SETTINGS.add : AVALON_DEAL_STAGES_SETTINGS.edit}
        submitLabel={
          stage === null ? AVALON_DEAL_STAGES_SETTINGS.addSubmit : AVALON_DEAL_STAGES_SETTINGS.save
        }
        busy={busy}
        notReady={avalonDealStagesProblem(after.stages.map((each) => each.name))}
        problem={problem}
        typed={name.trim() !== (stage?.name ?? "").trim() || place !== opened}
        remove={
          !held.can || stage === null || held.stages.length === 1 ? undefined : (
            <Button
              type="button"
              variant="ghost-destructive"
              disabled={busy}
              onClick={() => setRemoving(true)}
            >
              {AVALON_DEAL_STAGES_SETTINGS.remove}
            </Button>
          )
        }
        onSubmit={() => (unchanged ? props.onClose() : void send(change))}
        onClose={props.onClose}
      >
        <AvalonSettingsField
          label={AVALON_DEAL_STAGES_SETTINGS.name}
          help={stage === null ? undefined : AVALON_DEAL_STAGES_SETTINGS.nameHelp}
        >
          {(ids) => (
            <Input
              id={ids.control}
              value={name}
              maxLength={40}
              autoComplete="off"
              autoFocus
              onChange={(event) => setName(event.target.value)}
            />
          )}
        </AvalonSettingsField>
        {stage === null || held.stages.length < 2 ? null : (
          <AvalonSettingsField label={AVALON_DEAL_STAGES_SETTINGS.place}>
            {(ids) => (
              <div id={ids.control} className="flex items-center gap-2">
                <span className="me-auto text-sm text-foreground">
                  {AVALON_DEAL_STAGES_SETTINGS.placeOf(place + 1, held.stages.length)}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy || place === 0}
                  onClick={() => setPlace(place - 1)}
                >
                  <ArrowUpIcon />
                  {AVALON_DEAL_STAGES.up}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy || place === held.stages.length - 1}
                  onClick={() => setPlace(place + 1)}
                >
                  <ArrowDownIcon />
                  {AVALON_DEAL_STAGES.down}
                </Button>
              </div>
            )}
          </AvalonSettingsField>
        )}
      </AvalonSettingsFormDialog>
      {stage === null || !removing ? null : (
        <AvalonConfirm
          ask={{
            title: AVALON_DEAL_STAGES.removeTitle(stage.name),
            detail:
              open === 0
                ? AVALON_DEAL_STAGES_SETTINGS.removeEmptyDetail
                : AVALON_DEAL_STAGES.removeDetail(open),
            action: AVALON_DEAL_STAGES.removeConfirm(open),
            destructive: true,
          }}
          notReady={open > 0 && moveTo === null}
          onConfirm={() =>
            void send({ _tag: "remove", id: stage.id, moveTo: open === 0 ? null : moveTo })
          }
          onClose={() => setRemoving(false)}
        >
          {open === 0 ? null : (
            <>
              <Select value={moveTo ?? ""} onValueChange={(value) => setMoveTo(String(value))}>
                <SelectTrigger
                  aria-label={AVALON_DEAL_STAGES_SETTINGS.moveTo}
                  className="w-full min-w-0"
                >
                  <SelectValue>{others.find((each) => each.id === moveTo)?.name}</SelectValue>
                </SelectTrigger>
                <SelectPopup alignItemWithTrigger={false}>
                  {others.map((each) => (
                    <SelectItem key={each.id} value={each.id}>
                      {each.name}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
              <p className="text-xs text-muted-foreground">{AVALON_DEAL_STAGES.removeNote}</p>
            </>
          )}
        </AvalonConfirm>
      )}
    </>
  );
}

/** "A deal goes quiet after N days": the owner level picks it; everyone else reads it. */
function QuietDays(props: AvalonWorkTarget & { readonly held: AvalonDealStagesResult }) {
  const days = props.held.quietDays;
  const save = useAvalonDealQuietDaysSet(props);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (days === undefined) return null;
  return (
    <AvalonSettingsSection
      title={AVALON_DEAL_STAGES_SETTINGS.quietTitle}
      description={AVALON_DEAL_QUIET.detail}
      problem={problem}
    >
      <AvalonSettingsRow
        title={AVALON_DEAL_QUIET.title}
        detail={props.held.can ? undefined : AVALON_DEAL_QUIET.days(days)}
        control={
          props.held.can ? (
            <AvalonSettingsChoice
              label={AVALON_DEAL_QUIET.label}
              value={String(days)}
              disabled={busy}
              options={avalonDealQuietChoices(days).map((each) => ({
                value: String(each),
                label: AVALON_DEAL_QUIET.days(each),
              }))}
              onChange={async (picked) => {
                setBusy(true);
                setProblem(null);
                const outcome = await save(Number(picked));
                setBusy(false);
                if (!outcome.ok) setProblem(outcome.problem);
              }}
            />
          ) : undefined
        }
      />
    </AvalonSettingsSection>
  );
}
