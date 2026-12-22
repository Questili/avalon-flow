import { useAtomValue } from "@effect/atom-react";
import { avalonAgentDriverAllowed, PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts";
import { useGT } from "gt-react";

import { ProviderAuthenticationSection } from "../../components/settings/ProviderAuthenticationSection";
import {
  classifyProviderEnvironmentAccess,
  resolveRemoteOperateAccess,
} from "../../components/settings/ProviderSettingsPanel.logic";
import {
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "../../components/settings/settingsLayout";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import type { EnvironmentPresentation } from "../../state/environments";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { useEnvironmentSessionState } from "../../state/session";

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
  const environmentId = environment.environmentId;
  const settings = useEnvironmentSettings(environmentId);
  const loaded = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  const providers = loaded ?? EMPTY_SERVER_PROVIDERS;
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
  const readOnly = access.kind !== "editable";
  const shown = providers.filter((provider) =>
    avalonAgentDriverAllowed(provider.driver, settings.avalonNonClaudeAgents),
  );
  return (
    <SettingsPageContainer>
      {loaded != null && shown.length === 0 ? (
        <SettingsSection title={gt`AI accounts`}>
          <SettingsRow
            title={gt`Nothing to sign in to yet`}
            description={gt`Ask whoever runs ${{ environment: environment.label }} to set up an AI account there.`}
          />
        </SettingsSection>
      ) : null}
      {shown.map((provider) => {
        const name =
          provider.displayName ?? PROVIDER_DISPLAY_NAMES[provider.driver] ?? provider.driver;
        return (
          <SettingsSection key={provider.instanceId} title={name}>
            {provider.setup?.canAuthenticate && provider.enabled && provider.installed ? (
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
                description={gt`Not ready on ${{ environment: environment.label }} yet. Ask whoever runs it to set it up.`}
              />
            )}
          </SettingsSection>
        );
      })}
    </SettingsPageContainer>
  );
}
