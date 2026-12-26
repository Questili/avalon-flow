import {
  AVALON_PROVIDER_KEY,
  AVALON_PROVIDER_URL,
  ServerSettingsError,
  type ServerSettings,
  type ProviderInstanceId,
  validProviderBaseUrl,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

// A stored key must never follow a changed endpoint on a redacted settings echo.
export function validateProviderAccounts(
  current: ServerSettings,
  next: ServerSettings,
  settingsPath: string,
) {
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
      !validProviderBaseUrl(url) ||
      (key.valueRedacted && (oldUrl !== url || instance.driver !== old?.driver))
    ) {
      return Effect.fail(
        new ServerSettingsError({
          settingsPath,
          operation: "write-secret",
          providerInstanceId: id,
        }),
      );
    }
  }
  return Effect.void;
}
