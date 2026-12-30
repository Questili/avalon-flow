import {
  AVALON_PROVIDER_KEY,
  AVALON_PROVIDER_URL,
  validProviderBaseUrl,
} from "@t3tools/contracts/avalonProviders";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { ServerSettingsError, type ServerSettings } from "@t3tools/contracts/settings";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { agentFenceSwitchedOn } from "./fence/switch.ts";
import * as Effect from "effect/Effect";

// A stored key must never follow a changed endpoint on a redacted settings echo.
export const validateProviderAccounts = Effect.fn("AvalonProviderAccount.validate")(function* (
  current: ServerSettings,
  next: ServerSettings,
  settingsPath: string,
) {
  const fenced = agentFenceSwitchedOn(yield* HostProcess.Environment);
  for (const [id, instance] of Object.entries(next.providerInstances)) {
    const environment = instance.environment ?? [];
    const keys = environment.filter(({ name }) => name === AVALON_PROVIDER_KEY);
    const endpoints = environment.filter(({ name }) => name === AVALON_PROVIDER_URL);
    if (!keys.length && !endpoints.length) continue;
    const key = keys[0];
    const url = endpoints[0]?.value ?? "";
    const old = current.providerInstances[id as ProviderInstanceId];
    const oldUrl = old?.environment?.find(({ name }) => name === AVALON_PROVIDER_URL)?.value ?? "";
    if (
      keys.length !== 1 ||
      !key?.sensitive ||
      endpoints.length > 1 ||
      typeof url !== "string" ||
      (!validProviderBaseUrl(url, fenced) && !(key.valueRedacted && oldUrl === url)) ||
      (key.valueRedacted && (oldUrl !== url || instance.driver !== old?.driver))
    ) {
      return yield* new ServerSettingsError({
        settingsPath,
        operation: "write-secret",
        providerInstanceId: id,
      });
    }
  }
});
