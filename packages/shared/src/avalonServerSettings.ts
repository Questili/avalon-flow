import type * as Settings from "@t3tools/contracts/settings";

import { deepMerge, type DeepPartial } from "./Struct.ts";

type AvalonMergePatch = DeepPartial<
  Omit<Settings.ServerSettings, "avalonBackgroundModelSelection">
> &
  Pick<Settings.ServerSettingsPatch, "avalonBackgroundModelSelection">;

export function mergeAvalonSettings(current: Settings.ServerSettings, patch: AvalonMergePatch) {
  // The host's settings file, not a client patch, controls upkeep.
  const { avalonSessionUpkeep: _hostOnly, avalonBackgroundModelSelection, ...rest } = patch;
  const { avalonBackgroundModelSelection: previous, ...next } = deepMerge(current, rest);
  const model =
    avalonBackgroundModelSelection === undefined ? previous : avalonBackgroundModelSelection;
  return model === undefined || model === "default"
    ? next
    : { ...next, avalonBackgroundModelSelection: model };
}

type HiddenChange = NonNullable<Settings.ServerSettingsPatch["setModelsHidden"]>[number];
type Preferences = Settings.ModelPreferences["providerModelPreferences"][HiddenChange["provider"]];

export function mergeModelRefusal(
  preferences: Preferences,
  change: HiddenChange,
  hiddenModels: ReadonlyArray<string>,
) {
  // A refusal cannot replace a manual hide or an earlier refusal.
  if (change.refusedAt !== undefined && preferences.hiddenModels.includes(change.model)) return;
  // A conditional un-hide leaves the owner's own hide, and a refusal of another kind, as it is.
  if (
    change.ifRefusedBy !== undefined &&
    (preferences.refusedAt?.[change.model] === undefined ||
      (preferences.refusedKind?.[change.model] ?? "provider") !== change.ifRefusedBy)
  )
    return;
  const { refusedAt: previous, refusedKind: previousKind, ...kept } = preferences;
  const refusedAt = { ...previous };
  const refusedKind = { ...previousKind };
  if (!change.hidden) {
    delete refusedAt[change.model];
    delete refusedKind[change.model];
  } else if (change.refusedAt !== undefined) {
    refusedAt[change.model] = change.refusedAt;
    // Only a list's refusal is stored with its kind; one with none is the provider's.
    if (change.refusalKind === "list") refusedKind[change.model] = "list";
  }
  return {
    ...kept,
    hiddenModels,
    ...(Object.keys(refusedAt).length === 0 ? {} : { refusedAt }),
    ...(Object.keys(refusedKind).length === 0 ? {} : { refusedKind }),
  };
}
