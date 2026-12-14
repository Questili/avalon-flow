import { kinAgentDriverAllowed } from "@t3tools/contracts";

import { KIN_ONLY } from "./kinOnly";

export { KIN_ONLY };

/**
 * Providers on Settings → Providers. The Kin-only app has no coding threads, so it lists only the
 * providers its agents may run on, by the same rule as the agent's model picker.
 */
export const kinOnlyProviders = <Provider extends { readonly driver: string }>(
  providers: ReadonlyArray<Provider>,
  otherProviders: boolean,
  kinOnly = KIN_ONLY,
) =>
  kinOnly
    ? providers.filter((provider) => kinAgentDriverAllowed(provider.driver, otherProviders))
    : providers;
