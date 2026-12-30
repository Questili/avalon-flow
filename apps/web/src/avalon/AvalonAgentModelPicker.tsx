import {
  AVALON_AGENT_EFFORT,
  avalonAdvisedModels,
  avalonEffortOffAdvice,
  avalonHasEffort,
} from "@t3tools/client-runtime/avalon/avalonAgentPage";
import { avalonLeadNoModel } from "@t3tools/client-runtime/avalon/avalonLeadPresentation";
import { avalonModelCostAdvice } from "@t3tools/client-runtime/avalon/avalonModelCost";
import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import type { AvalonWorkLane } from "@t3tools/contracts/avalonModelRouting";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { createModelSelection } from "@t3tools/shared/model";
import { useRouter } from "@tanstack/react-router";
import { useMessages } from "gt-react";

import { ProviderModelPicker } from "../components/chat/ProviderModelPicker";
import { TraitsPicker } from "../components/chat/TraitsPicker";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "../components/settings/settingsLayout";
import { Alert, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { useEnvironmentScope } from "../state/session";
import { openAvalonAiAccounts } from "./avalonSettingsAddress";
import { useAvalonAgentModels } from "./useAvalonAgentModels";

/**
 * T3's own model picker and effort control, limited to the models agents can run on, with Avalon's
 * effort advice under them: a newly picked model starts at Medium. A heavy model also says what
 * it costs to run on `lane`'s work (an agent's own work unless given).
 */
export function AvalonAgentModelPicker(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly selection: ModelSelection;
  readonly lane?: AvalonWorkLane;
  readonly disabled?: boolean;
  readonly onChange: (selection: ModelSelection) => void;
  /** Opens AI accounts in place of whatever holds the picker, which would stay open behind it. */
  readonly onSignIn?: () => void;
}) {
  const m = useMessages();
  const router = useRouter();
  const { checking, instanceEntries, modelOptionsByInstance, withMediumEffort } =
    useAvalonAgentModels(props.environmentId);
  const canSignIn = useEnvironmentScope(props.environmentId, AuthProvidersManageScope);
  if (!checking && instanceEntries.length === 0) {
    const noModel = avalonLeadNoModel(canSignIn);
    return (
      <Alert variant="info">
        <AlertDescription>
          {m(noModel.detail)}
          {noModel.signIn === null ? null : (
            <Button
              type="button"
              variant="outline"
              size="multiline"
              className="max-w-full self-start"
              onClick={props.onSignIn ?? (() => openAvalonAiAccounts(router.history))}
            >
              {m(noModel.signIn)}
            </Button>
          )}
        </AlertDescription>
      </Alert>
    );
  }
  const { selection } = props;
  const entry = instanceEntries.find((one) => one.instanceId === selection.instanceId);
  const offAdvice = entry !== undefined && avalonEffortOffAdvice(selection, entry.models);
  const cost = avalonModelCostAdvice(
    { lane: props.lane ?? "lead", driver: entry?.driverKind, model: selection.model },
    m,
  );
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-1.5">
        <ProviderModelPicker
          environmentId={props.environmentId}
          disabled={props.disabled === true}
          activeInstanceId={selection.instanceId}
          model={selection.model}
          lockedProvider={null}
          instanceEntries={instanceEntries}
          modelOptionsByInstance={modelOptionsByInstance}
          isComposerOwned={false}
          triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
          settingLabel={props.label}
          onInstanceModelChange={(instanceId, model) =>
            props.onChange(withMediumEffort(createModelSelection(instanceId, model)))
          }
        />
        {entry === undefined ? null : (
          <TraitsPicker
            provider={entry.driverKind}
            models={avalonAdvisedModels(entry.models)}
            model={selection.model}
            modelOptions={selection.options ?? []}
            allowPromptInjectedEffort={false}
            disabled={props.disabled === true}
            triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
            onModelOptionsChange={(options) =>
              props.onChange(createModelSelection(selection.instanceId, selection.model, options))
            }
          />
        )}
      </div>
      {entry === undefined || !avalonHasEffort(selection, entry.models) ? null : (
        <p
          className={
            offAdvice ? "text-xs text-warning-foreground" : "text-xs text-muted-foreground"
          }
        >
          {AVALON_AGENT_EFFORT.advice}
        </p>
      )}
      {cost === null ? null : (
        <p
          className={
            cost.tone === "warning"
              ? "text-xs text-warning-foreground"
              : "text-xs text-muted-foreground"
          }
        >
          {cost.text}
        </p>
      )}
    </div>
  );
}
