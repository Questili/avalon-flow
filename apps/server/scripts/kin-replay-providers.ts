// @effect-diagnostics globalConsole:off -- this developer subprocess returns one JSON value.
import { BUILT_IN_DRIVERS } from "../src/provider/builtInDrivers.ts";
import { DEV_REPLAY_INSTANCE_ID } from "../src/provider/ProviderInstanceRegistryHydration.ts";

console.log(
  JSON.stringify({
    ...Object.fromEntries(
      BUILT_IN_DRIVERS.map(({ driverKind }) => [
        driverKind,
        { driver: driverKind, enabled: false },
      ]),
    ),
    [DEV_REPLAY_INSTANCE_ID]: { driver: "acpRegistry", enabled: false },
  }),
);
