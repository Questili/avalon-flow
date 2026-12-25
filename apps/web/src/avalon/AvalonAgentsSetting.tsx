import { useMessages } from "gt-react";
import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_AGENT_PAGE,
  avalonAgentModelLine,
} from "@t3tools/client-runtime/avalon/avalonAgentPage";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_AGENTS_COPY,
  AVALON_AGENTS_PAGE,
  AVALON_BACKGROUND_MODEL,
  AVALON_OTHER_PROVIDER_AGENTS,
  avalonBackgroundModel,
  avalonLeadModelName,
} from "@t3tools/client-runtime/avalon/avalonLeadPresentation";
import { avalonFormTyped } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { DEFAULT_AVALON_BACKGROUND_MODEL_SELECTION, type ModelSelection } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";

import { useSearchableSetting } from "../components/settings/settingsSearch";
import { Radio, RadioGroup } from "../components/ui/radio-group";
import { Switch } from "../components/ui/switch";
import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../hooks/useSettings";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useAtomCommand } from "../state/use-atom-command";
import { AvalonAgentModelPicker } from "./AvalonAgentModelPicker";
import { useAvalonAgentModels } from "./useAvalonAgentModels";
import { avalonClient } from "./avalonClient";
import { AvalonSettingsField, AvalonSettingsFormDialog } from "./settings/AvalonSettingsControls";
import {
  AvalonManagedDetail,
  avalonManagedControlProps,
  useAvalonManagedBy,
} from "./settings/AvalonManagedSetting";
import {
  AvalonSettingsRow,
  AvalonSettingsSection,
  AvalonSettingsStatus,
} from "./settings/AvalonSettingsLayout";
import { useAvalonOwnerLevel } from "./useAvalonOwnerLevel";
import type { AvalonWorkTarget } from "./useAvalonWork";

/**
 * Settings → Agents, below the list: what new agents start on, then the experiment that lets
 * agents run on other providers. Host switches stay with owners.
 */
export function AvalonAgentDefaultsSections(props: AvalonWorkTarget) {
  const owner = useAvalonOwnerLevel(props.environmentId);
  const canSet = useAtomValue(avalonClient.agentDefaultsSet.permissionAtom(props.environmentId));
  return (
    <>
      {canSet ? <CompanyDefault {...props} /> : null}
      {owner && AVALON_OTHER_PROVIDER_AGENTS.available ? <OtherProviderAgents {...props} /> : null}
    </>
  );
}

/** The host's experimental switch that lets agents use providers behind a switch; it saves on flip. */
function OtherProviderAgents(props: AvalonWorkTarget) {
  const settings = useEnvironmentSettings(props.environmentId);
  const updateSettings = useUpdateEnvironmentSettings(props.environmentId);
  const managedBy = useAvalonManagedBy(props.environmentId, "avalonNonClaudeAgents");
  return (
    <AvalonSettingsSection
      title={AVALON_OTHER_PROVIDER_AGENTS.section}
      searchId="avalon-other-agents"
    >
      <AvalonSettingsRow
        title={AVALON_OTHER_PROVIDER_AGENTS.row}
        wrap
        detail={
          <AvalonManagedDetail managedBy={managedBy} id="avalon-other-agents-lock">
            {AVALON_OTHER_PROVIDER_AGENTS.rowDetail(AVALON_OTHER_PROVIDER_AGENTS.signInWeb)}
          </AvalonManagedDetail>
        }
        control={
          <Switch
            checked={settings.avalonNonClaudeAgents}
            onCheckedChange={(checked) =>
              void updateSettings({ avalonNonClaudeAgents: Boolean(checked) })
            }
            aria-label={AVALON_OTHER_PROVIDER_AGENTS.row}
            {...avalonManagedControlProps(managedBy, "avalon-other-agents-lock")}
          />
        }
      />
    </AvalonSettingsSection>
  );
}

/** The host's model for background checks, in its three states; a form changes it and takes it back. */
function BackgroundModel(props: AvalonWorkTarget) {
  const { environmentId } = props;
  const settings = useEnvironmentSettings(environmentId);
  const { providers, offered, checking } = useAvalonAgentModels(environmentId);
  const [editing, setEditing] = useState(false);
  const managedBy = useAvalonManagedBy(environmentId, "avalonBackgroundModelSelection");
  const state = avalonBackgroundModel(
    settings.avalonBackgroundModelSelection,
    checking ? null : offered,
  );
  const lineOf = (selection: ModelSelection) =>
    avalonAgentModelLine(avalonLeadModelName(selection.model, providers), selection);
  const detail =
    state.kind === "each"
      ? AVALON_BACKGROUND_MODEL.each
      : state.runs
        ? AVALON_BACKGROUND_MODEL.detail(lineOf(state.selection), state.kind)
        : AVALON_BACKGROUND_MODEL.cantRun(lineOf(state.selection));
  return (
    <>
      <AvalonSettingsRow
        title={AVALON_BACKGROUND_MODEL.row}
        wrap
        detail={
          <AvalonManagedDetail managedBy={managedBy} id="avalon-background-model-lock">
            {detail}
          </AvalonManagedDetail>
        }
        status={
          state.kind !== "each" && !state.runs ? (
            <AvalonSettingsStatus tone="attention">
              {AVALON_BACKGROUND_MODEL.cantRunStatus}
            </AvalonSettingsStatus>
          ) : null
        }
        openLabel={AVALON_BACKGROUND_MODEL.title}
        {...(managedBy === undefined ? { onOpen: () => setEditing(true) } : {})}
      />
      {editing && managedBy === undefined ? (
        <BackgroundModelDialog
          environmentId={environmentId}
          state={state}
          lineOf={lineOf}
          offered={checking ? null : offered}
          onClose={() => setEditing(false)}
        />
      ) : null}
    </>
  );
}

function BackgroundModelDialog(props: {
  readonly environmentId: AvalonWorkTarget["environmentId"];
  readonly state: ReturnType<typeof avalonBackgroundModel>;
  readonly lineOf: (selection: ModelSelection) => string;
  readonly offered: ReadonlyArray<ModelSelection> | null;
  readonly onClose: () => void;
}) {
  const updateSettings = useUpdateEnvironmentSettings(props.environmentId);
  const [initialChoice] = useState<"default" | "chosen" | "each">(props.state.kind);
  const [initialModel] = useState(
    props.state.kind === "chosen"
      ? props.state.selection
      : DEFAULT_AVALON_BACKGROUND_MODEL_SELECTION,
  );
  const [choice, setChoice] = useState<"default" | "chosen" | "each">(initialChoice);
  const [model, setModel] = useState(initialModel);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const typed = avalonFormTyped(
    { choice: initialChoice, model: initialChoice === "chosen" ? initialModel : null },
    { choice, model: choice === "chosen" ? model : null },
  );
  const defaultLine = props.lineOf(DEFAULT_AVALON_BACKGROUND_MODEL_SELECTION);
  const picked = avalonBackgroundModel(
    choice === "default" ? undefined : choice === "each" ? null : model,
    props.offered,
  );
  const submit = () => {
    setBusy(true);
    setProblem(null);
    updateSettings(
      {
        avalonBackgroundModelSelection:
          choice === "default" ? "default" : choice === "each" ? null : model,
      },
      {
        onSaved: props.onClose,
        onFailed: () => {
          setBusy(false);
          setProblem(AVALON_AGENTS_COPY.saveFailed);
        },
      },
    );
  };
  const choices = [
    { value: "default", label: AVALON_BACKGROUND_MODEL.useDefault(defaultLine) },
    { value: "chosen", label: AVALON_BACKGROUND_MODEL.another },
    { value: "each", label: AVALON_BACKGROUND_MODEL.eachChoice },
  ] as const;
  return (
    <AvalonSettingsFormDialog
      title={AVALON_BACKGROUND_MODEL.title}
      description={AVALON_BACKGROUND_MODEL.description}
      submitLabel={AVALON_BACKGROUND_MODEL.save}
      busy={busy}
      problem={problem}
      typed={typed}
      onSubmit={submit}
      onClose={props.onClose}
    >
      <AvalonSettingsField
        label={AVALON_BACKGROUND_MODEL.choices}
        {...(picked.kind !== "each" && !picked.runs
          ? { help: AVALON_BACKGROUND_MODEL.cantRun(props.lineOf(picked.selection)) }
          : {})}
      >
        {(ids) => (
          <RadioGroup
            aria-labelledby={ids.label}
            value={choice}
            disabled={busy}
            onValueChange={(value) => {
              const next = choices.find((one) => one.value === value)?.value;
              if (next !== undefined) setChoice(next);
            }}
          >
            {choices.map((one) => (
              <div key={one.value} className="flex flex-col gap-2">
                <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2 hover:bg-accent">
                  <Radio value={one.value} />
                  <span className="text-pretty text-sm text-foreground">{one.label}</span>
                </label>
                {one.value === "chosen" && choice === "chosen" ? (
                  <div className="ps-9">
                    <AvalonAgentModelPicker
                      environmentId={props.environmentId}
                      label={AVALON_BACKGROUND_MODEL.model}
                      selection={model}
                      lane="background"
                      disabled={busy}
                      onChange={setModel}
                    />
                  </div>
                ) : null}
              </div>
            ))}
          </RadioGroup>
        )}
      </AvalonSettingsField>
    </AvalonSettingsFormDialog>
  );
}

/** The model and effort new agents start on: a row saying it, opening a form to change both. */
function CompanyDefault(props: AvalonWorkTarget) {
  const { environmentId, orgId } = props;
  const searchableSetting = useSearchableSetting();
  const defaultsAtom = avalonClient.agentDefaults({ environmentId, input: { orgId } });
  const defaults = Option.getOrNull(AsyncResult.value(useAtomValue(defaultsAtom)));
  const { providers } = useAvalonAgentModels(environmentId);
  const [editing, setEditing] = useState(false);
  const base = defaults?.model ?? null;
  const line =
    base === null ? null : avalonAgentModelLine(avalonLeadModelName(base.model, providers), base);
  return (
    <AvalonSettingsSection
      title={AVALON_AGENTS_PAGE.forNew}
      searchId={searchableSetting("avalon-agent-model").id}
    >
      <AvalonSettingsRow
        title={AVALON_AGENTS_PAGE.model}
        detail={line ?? undefined}
        openLabel={AVALON_AGENTS_PAGE.defaultsTitle}
        {...(base === null ? {} : { onOpen: () => setEditing(true) })}
      />
      <BackgroundModel {...props} />
      {editing && base !== null ? (
        <DefaultsDialog
          {...props}
          base={base}
          unchosen={defaults?.chosen === false}
          onSaved={() => appAtomRegistry.refresh(defaultsAtom)}
          onClose={() => setEditing(false)}
        />
      ) : null}
    </AvalonSettingsSection>
  );
}

function DefaultsDialog(
  props: AvalonWorkTarget & {
    readonly base: ModelSelection;
    readonly unchosen: boolean;
    readonly onSaved: () => void;
    readonly onClose: () => void;
  },
) {
  const m = useMessages();
  const { environmentId, orgId } = props;
  const save = useAtomCommand(avalonClient.agentDefaultsSet, { reportFailure: false });
  const [opened] = useState(props.base);
  const [model, setModel] = useState(props.base);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setProblem(null);
    const outcome = await save({ environmentId, input: { orgId, model } });
    setBusy(false);
    props.onSaved();
    if (AsyncResult.isSuccess(outcome)) props.onClose();
    else
      setProblem(
        avalonFailureText(
          squashAtomCommandFailure(outcome),
          AVALON_AGENTS_COPY.saveFailed,
          undefined,
          m,
        ),
      );
  };
  return (
    <AvalonSettingsFormDialog
      title={AVALON_AGENTS_PAGE.defaultsTitle}
      description={
        props.unchosen
          ? `${AVALON_AGENT_PAGE.defaultsDetail} ${AVALON_AGENT_PAGE.defaultsUnchosen}`
          : AVALON_AGENT_PAGE.defaultsDetail
      }
      submitLabel={AVALON_AGENTS_PAGE.save}
      busy={busy}
      problem={problem}
      typed={avalonFormTyped(opened, model)}
      onSubmit={() => void submit()}
      onClose={props.onClose}
    >
      <AvalonSettingsField label={AVALON_AGENTS_PAGE.defaultsLabel}>
        {() => (
          <AvalonAgentModelPicker
            environmentId={environmentId}
            label={AVALON_AGENTS_PAGE.defaultsLabel}
            selection={model}
            disabled={busy}
            onChange={setModel}
          />
        )}
      </AvalonSettingsField>
    </AvalonSettingsFormDialog>
  );
}
