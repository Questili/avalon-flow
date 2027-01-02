import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  AVALON_AGENT_EFFORT,
  avalonAdviseEffort,
  avalonEffortOffAdvice,
  avalonHasEffort,
  avalonWithMediumEffort,
} from "@t3tools/client-runtime/avalon/avalonAgentPage";
import {
  avalonLeadAccounts,
  avalonLeadModelName,
} from "@t3tools/client-runtime/avalon/avalonLeadPresentation";
import { avalonModelCostAdvice } from "@t3tools/client-runtime/avalon/avalonModelCost";
import { isReasoningSelect } from "@t3tools/client-runtime/model-traits";
import { useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Menu } from "./components/AvalonMenu";
import { buildModelOptions, type ModelOption } from "../../lib/modelOptions";
import { useEnvironmentServerConfig } from "../../state/entities";
import { useAvalonTextStacks } from "./components/avalonTextGrows";

/** The models this server offers that agents may run on, as T3's own model menu lists them. */
export function useAvalonAgentModelOptions(environmentId: EnvironmentId | null) {
  const config = useEnvironmentServerConfig(environmentId);
  const { signedIn, checking } = avalonLeadAccounts(
    config?.providers ?? null,
    config?.settings.avalonNonClaudeAgents === true,
  );
  const modelOptions = buildModelOptions(config, null, undefined, null).filter(
    (option) =>
      signedIn.has(option.selection.instanceId) && !option.isUnavailable && !option.isHidden,
  );
  return { modelOptions, checking };
}

const modelsOn = (options: ReadonlyArray<ModelOption>, selection: ModelSelection) =>
  options
    .filter((option) => option.selection.instanceId === selection.instanceId)
    .map((option) => ({ slug: option.selection.model, capabilities: option.capabilities }));

/** A model picked on the phone, at Medium effort when it offers Medium. */
export const avalonPickedModel = (options: ReadonlyArray<ModelOption>, selection: ModelSelection) =>
  avalonWithMediumEffort(
    { instanceId: selection.instanceId, model: selection.model },
    modelsOn(options, selection),
  );

/**
 * Avalon's advice under the model rows: effort, in the warning tone when the chosen effort is off it,
 * and what a heavy model costs to run.
 */
export function AvalonAgentEffortAdvice(props: {
  readonly value: ModelSelection;
  readonly options: ReadonlyArray<ModelOption>;
}) {
  const m = useMessages();
  const models = modelsOn(props.options, props.value);
  const effort = avalonHasEffort(props.value, models);
  const driver = props.options.find(
    (option) => option.selection.instanceId === props.value.instanceId,
  )?.providerDriver;
  const cost = avalonModelCostAdvice({ lane: "lead", driver, model: props.value.model }, m);
  if (!effort && cost === null) return null;
  const off = effort && avalonEffortOffAdvice(props.value, models);
  return (
    <View className="gap-1">
      {effort ? (
        <Text
          textRole="footnote"
          className={off ? "px-4 text-warning-foreground" : "px-4 text-foreground-muted"}
        >
          {AVALON_AGENT_EFFORT.advice}
        </Text>
      ) : null}
      {cost === null ? null : (
        <Text
          textRole="footnote"
          className={
            cost.tone === "warning" ? "px-4 text-warning-foreground" : "px-4 text-foreground-muted"
          }
        >
          {cost.text}
        </Text>
      )}
    </View>
  );
}

/** The effort row of an agent's model: Medium and High first and marked. Null when it has none. */
export function AvalonAgentEffortRow(props: {
  readonly label: string;
  readonly value: ModelSelection;
  readonly options: ReadonlyArray<ModelOption>;
  readonly disabled: boolean;
  readonly onPick: (selection: ModelSelection) => void;
}) {
  const reasoning = props.options
    .find(
      (option) =>
        option.selection.instanceId === props.value.instanceId &&
        option.selection.model === props.value.model,
    )
    ?.capabilities?.optionDescriptors?.find(isReasoningSelect);
  const advised = reasoning === undefined ? undefined : avalonAdviseEffort(reasoning);
  if (advised === undefined || !isReasoningSelect(advised)) return null;
  const chosenId = props.value.options?.find((option) => option.id === advised.id)?.value;
  const chosen =
    advised.options.find((option) => option.id === chosenId) ??
    advised.options.find((option) => option.isDefault === true);
  return (
    <Menu
      accessible
      accessibilityRole="button"
      accessibilityLabel={`${props.label}: ${chosen?.label ?? ""}`}
      actions={advised.options.map((option) => ({
        id: option.id,
        title: option.label,
        ...(option.description === undefined ? {} : { subtitle: option.description }),
        state: option.id === chosen?.id ? ("on" as const) : ("off" as const),
      }))}
      onPressAction={({ nativeEvent }) =>
        !props.disabled &&
        props.onPick({
          ...props.value,
          options: [
            ...(props.value.options ?? []).filter((option) => option.id !== advised.id),
            { id: advised.id, value: nativeEvent.event },
          ],
        })
      }
    >
      <Pressable
        disabled={props.disabled}
        className="min-h-11 flex-row items-center gap-3 border-t border-border-subtle px-4 py-3"
      >
        <AvalonModelWords label={props.label} value={chosen?.label ?? ""} />
        <SymbolView name="chevron.down" size={13} tintColorClassName="accent-icon-muted" />
      </Pressable>
    </Menu>
  );
}

/** An agent's model: a row that opens the models the server offers agents as a menu. */
export function AvalonAgentModelRow(props: {
  readonly label: string;
  readonly value: ModelSelection;
  /** Its name when the menu doesn't list it, such as a model the server no longer offers. */
  readonly valueName?: string;
  readonly options: ReadonlyArray<ModelOption>;
  readonly disabled: boolean;
  readonly borderTop?: boolean;
  readonly onPick: (selection: ModelSelection) => void;
}) {
  const same = (option: ModelOption) =>
    option.selection.instanceId === props.value.instanceId &&
    option.selection.model === props.value.model;
  const current = props.options.find(same);
  // With more than one provider or account listed, each name says which.
  const accounts = new Set(props.options.map((option) => option.providerKey)).size > 1;
  const name = (option: ModelOption) =>
    accounts ? `${option.label} · ${option.providerLabel}` : option.label;
  const shown =
    current === undefined
      ? (props.valueName ?? avalonLeadModelName(props.value.model, null))
      : name(current);
  return (
    <Menu
      accessible
      accessibilityRole="button"
      accessibilityLabel={`${props.label}: ${shown}`}
      actions={props.options.map((option) => ({
        id: option.key,
        title: name(option),
        state: same(option) ? ("on" as const) : ("off" as const),
      }))}
      onPressAction={({ nativeEvent }) => {
        const picked = props.options.find((option) => option.key === nativeEvent.event);
        if (!props.disabled && picked !== undefined) props.onPick(picked.selection);
      }}
    >
      <Pressable
        disabled={props.disabled}
        className={
          props.borderTop
            ? "min-h-11 flex-row items-center gap-3 border-t border-border-subtle px-4 py-3"
            : "min-h-11 flex-row items-center gap-3 px-4 py-3"
        }
      >
        <AvalonModelWords label={props.label} value={shown} />
        <SymbolView name="chevron.down" size={13} tintColorClassName="accent-icon-muted" />
      </Pressable>
    </Menu>
  );
}

/** A row's name and the model chosen for it, which goes under the name once the text is large. */
function AvalonModelWords(props: { readonly label: string; readonly value: string }) {
  const stacks = useAvalonTextStacks();
  return stacks ? (
    <View className="min-w-0 flex-1 gap-1">
      <Text className="text-base text-foreground">{props.label}</Text>
      <Text className="text-base text-foreground-muted">{props.value}</Text>
    </View>
  ) : (
    <>
      <Text className="min-w-0 flex-1 text-base text-foreground">{props.label}</Text>
      <Text className="shrink text-right text-base text-foreground-muted" numberOfLines={1}>
        {props.value}
      </Text>
    </>
  );
}
