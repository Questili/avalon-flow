import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";

const configured = (enabled: boolean) =>
  ConfigProvider.fromUnknown({ KIN_AGENT_WORK_LIMITS: enabled });

export const workLimitsForTest = (enabled: boolean) =>
  ConfigProvider.layerAdd(configured(enabled), {
    asPrimary: true,
  });

export const withWorkLimitsForTest = (enabled: boolean) =>
  Effect.updateService(ConfigProvider.ConfigProvider, (current) =>
    ConfigProvider.orElse(configured(enabled), current),
  );
