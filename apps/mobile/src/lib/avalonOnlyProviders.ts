import { avalonAgentDriverAllowed } from "@t3tools/contracts/avalonProviders";

import { AVALON_ONLY } from "./avalonOnly";

export { AVALON_ONLY };

/**
 * Providers on Settings → Providers. The Avalon-only app has no coding threads, so it lists only the
 * providers its agents may run on, by the same rule as the agent's model picker.
 */
export const avalonOnlyProviders = <Provider extends { readonly driver: string }>(
  providers: ReadonlyArray<Provider>,
  otherProviders: boolean,
  avalonOnly = AVALON_ONLY,
) =>
  avalonOnly
    ? providers.filter((provider) => avalonAgentDriverAllowed(provider.driver, otherProviders))
    : providers;
