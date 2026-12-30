import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ServerSettings } from "@t3tools/contracts/settings";

import { driverOf } from "../lead/leadModels.ts";
import { avalonProviderOf } from "../lead/turn/providers.ts";

export const isDreamDriver = (driver: string | undefined) =>
  avalonProviderOf(driver)?.backgroundRun !== undefined;

export const modelChangeNotice = (
  settings: ServerSettings,
  previous: ModelSelection,
  current: ModelSelection,
  name: string,
  model: string,
) => {
  if (previous.model === current.model && previous.instanceId === current.instanceId)
    return undefined;
  const ran = isDreamDriver(driverOf(settings, previous));
  const runs = isDreamDriver(driverOf(settings, current));
  if (!runs)
    return ran
      ? `Avalon Flow's nightly memory update stops while ${name} runs on ${model}. Choose a model that supports nightly updates to resume them.`
      : undefined;
  return ran
    ? `Avalon Flow's nightly memory update now runs on ${model}, the model ${name} uses.`
    : `Avalon Flow's nightly memory update starts again tonight on ${model}, the model ${name} uses.`;
};
