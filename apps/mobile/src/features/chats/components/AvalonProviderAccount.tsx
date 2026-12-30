import { useAtomValue } from "@effect/atom-react";
import { avalonAgentDriverAllowed } from "@t3tools/contracts/avalonProviders";
import { useGT } from "gt-react-native";
import type { ComponentProps } from "react";

import { serverEnvironment } from "../../../state/server";
import { SettingsSection } from "../../settings/components/SettingsSection";
import { ProviderAccount } from "../../settings/ProviderAccount";
import { AvalonKeyAccount } from "./AvalonKeyAccount";

/**
 * T3's sign-in for one provider, with the API key Avalon Flow keeps for it. A host that takes
 * API keys only never offers the sign-in.
 */
export function AvalonProviderAccount(props: ComponentProps<typeof ProviderAccount>) {
  const { environment, provider } = props;
  const gt = useGT();
  const keysOnly = useAtomValue(
    serverEnvironment.configValueAtom(environment.environmentId),
    (config) => config?.managedPolicy?.limits?.apiKeyOnly === true,
  );
  const keyOnly = keysOnly && avalonAgentDriverAllowed(provider.driver, true);
  if (!provider.setup?.apiKey && !keyOnly) return <ProviderAccount {...props} />;
  const signsIn =
    !keyOnly && provider.enabled && provider.installed && provider.setup?.canAuthenticate === true;
  const key = (
    <AvalonKeyAccount
      key="avalon-key"
      environment={environment}
      provider={provider}
      underSignIn={signsIn}
    />
  );
  return signsIn ? (
    <ProviderAccount {...props} signInKey={{ row: key, footer: undefined }} />
  ) : (
    <SettingsSection title={props.title ?? gt`Account`}>{key}</SettingsSection>
  );
}
