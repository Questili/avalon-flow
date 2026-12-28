// oxlint-disable effecttsgo/global-console -- this developer subprocess returns one JSON value.
import { BUILT_IN_DRIVERS } from "../src/provider/builtInDrivers.ts";
import { DEV_REPLAY_INSTANCE_ID } from "../src/provider/ProviderInstanceRegistryHydration.ts";

console.log(
  JSON.stringify({
    instances: {
      ...Object.fromEntries(
        BUILT_IN_DRIVERS.map(({ driverKind }) => [
          driverKind,
          { driver: driverKind, enabled: false },
        ]),
      ),
      [DEV_REPLAY_INSTANCE_ID]: { driver: "acpRegistry", enabled: false },
    },
    commands: BUILT_IN_DRIVERS.flatMap(({ defaultConfig }) => {
      const value: unknown = defaultConfig();
      if (typeof value !== "object" || value === null || !("binaryPath" in value)) return [];
      const binary = value.binaryPath;
      return typeof binary === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(binary)
        ? [binary]
        : [];
    }),
  }),
);
