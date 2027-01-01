import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_PROVIDER_FACTS,
  avalonAgentDriverAllowed,
} from "@t3tools/contracts/avalonProviders";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { isManagedDriverAllowed } from "@t3tools/contracts/managedPolicy";
import type { ServerProvider } from "@t3tools/contracts/server";
import { useGT, useMessages } from "gt-react";
import { accountCopy, useProviderAccount } from "@t3tools/client-runtime/avalon/providerAccount";
import { AVALON_MODEL_COST } from "@t3tools/client-runtime/avalon/avalonModelCost";
import {
  classifyProviderEnvironmentAccess,
  resolveRemoteOperateAccess,
} from "@t3tools/client-runtime/provider-instance-settings";
import { Button } from "../../components/ui/button";

import { ProviderAuthenticationSection } from "../../components/settings/ProviderAuthenticationSection";
import {
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "../../components/settings/settingsLayout";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import type { EnvironmentPresentation } from "../../state/environments";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { useEnvironmentSessionState } from "../../state/session";

/** The AI accounts agents can run on, and whether this session may sign them in. */
export function useAvalonAiAccounts(environment: EnvironmentPresentation) {
  const { environmentId } = environment;
  const settings = useEnvironmentSettings(environmentId);
  const loaded = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  const sessionState = useEnvironmentSessionState(environmentId);
  const access = classifyProviderEnvironmentAccess({
    connectionPhase: environment.connection.phase,
    hasServerConfig: environment.serverConfig !== null,
    operateAccess: resolveRemoteOperateAccess({
      session: sessionState.data,
      isPending: sessionState.isPending,
      hasError: sessionState.hasError,
    }),
  });
  return {
    loaded: loaded != null,
    readOnly: access.kind !== "editable",
    shown: AVALON_PROVIDER_FACTS.flatMap(({ driver }) =>
      avalonAgentDriverAllowed(driver, settings.avalonNonClaudeAgents) &&
      isManagedDriverAllowed(
        environment.serverConfig?.managedPolicy,
        driver as ServerProvider["driver"],
      )
        ? (loaded ?? EMPTY_SERVER_PROVIDERS).filter((provider) => provider.driver === driver)
        : [],
    ),
  };
}

export const avalonAiAccountName = (provider: ServerProvider) =>
  provider.displayName ??
  AVALON_PROVIDER_FACTS.find(({ driver }) => driver === provider.driver)?.label ??
  provider.driver;

/**
 * Settings → Providers in the Avalon web app: the AI accounts agents can run on, each signed in or
 * not, with its one action. T3 Code's provider editor serves coding threads, which this app has none of.
 */
export function AvalonProvidersPage({
  environment,
}: {
  readonly environment: EnvironmentPresentation;
}) {
  const gt = useGT();
  const m = useMessages();
  const environmentId = environment.environmentId;
  const { loaded, readOnly, shown } = useAvalonAiAccounts(environment);
  return (
    <SettingsPageContainer>
      {shown.length > 0 ? (
        <p className="text-xs text-muted-foreground">{m(AVALON_MODEL_COST.signIns)}</p>
      ) : null}
      {loaded && shown.length === 0 ? (
        <SettingsSection title={gt`AI accounts`}>
          <SettingsRow
            title={gt`Nothing to sign in to yet`}
            description={gt`Ask whoever runs ${{ environment: environment.label }} to set up an AI account there.`}
          />
        </SettingsSection>
      ) : null}
      {shown.map((provider) => {
        return (
          <SettingsSection key={provider.instanceId} title={avalonAiAccountName(provider)}>
            {!provider.enabled || !provider.installed ? (
              <ProviderAvailability
                provider={provider}
                environmentId={environmentId}
                readOnly={readOnly}
              />
            ) : provider.setup?.apiKey ||
              provider.setup?.canAuthenticate ||
              environment.serverConfig?.managedPolicy?.limits?.apiKeyOnly ? (
              <ProviderAuthenticationSection
                environmentId={environmentId}
                environmentLabel={environment.label}
                instanceId={provider.instanceId}
                provider={provider}
                readOnly={readOnly}
              />
            ) : (
              <SettingsRow
                title={gt`Account`}
                description={
                  provider.message ??
                  gt`Update Avalon Flow on ${{ computer: environment.label }} to manage ${{ name: avalonAiAccountName(provider) }}.`
                }
              />
            )}
          </SettingsSection>
        );
      })}
    </SettingsPageContainer>
  );
}

interface AvailabilityProps {
  readonly environmentId: EnvironmentId;
  readonly provider: ServerProvider;
  readonly readOnly: boolean;
}

function ProviderAvailability({ environmentId, provider, readOnly }: AvailabilityProps) {
  const m = useMessages();
  const gt = useGT();
  const settings = useEnvironmentSettings(environmentId);
  const account = useProviderAccount(
    serverEnvironment,
    environmentId,
    provider,
    settings.providerInstances[provider.instanceId],
  );
  const install = provider.enabled;
  const unavailable = install && !provider.setup?.canInstall;
  const label = install
    ? account.installing
      ? accountCopy.installing
      : accountCopy.install
    : accountCopy.enable;
  return (
    <SettingsRow
      title={install ? gt`Not installed` : gt`Off`}
      description={
        unavailable
          ? m(accountCopy.unavailable)
          : account.error
            ? m(account.error)
            : account.installMessage
      }
      control={
        !readOnly && !unavailable ? (
          <Button
            size="sm"
            variant="outline"
            disabled={account.busy}
            onClick={() => void account.run(install ? "install" : "enable")}
          >
            {m(label)}
          </Button>
        ) : undefined
      }
    />
  );
}
