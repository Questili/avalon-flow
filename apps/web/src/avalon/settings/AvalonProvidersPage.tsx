import { useAtomValue } from "@effect/atom-react";
import {
  avalonAgentDriverAllowed,
  PROVIDER_DISPLAY_NAMES,
  type ServerProvider,
} from "@t3tools/contracts";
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
    // Those an owner had to let agents use come last.
    shown: (loaded ?? EMPTY_SERVER_PROVIDERS)
      .filter((provider) =>
        avalonAgentDriverAllowed(provider.driver, settings.avalonNonClaudeAgents),
      )
      .toSorted(
        (one, other) =>
          Number(avalonAgentDriverAllowed(other.driver, false)) -
          Number(avalonAgentDriverAllowed(one.driver, false)),
      ),
  };
}

export const avalonAiAccountName = (provider: ServerProvider) =>
  provider.displayName ?? PROVIDER_DISPLAY_NAMES[provider.driver] ?? provider.driver;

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
  const { loaded, readOnly, shown } = useAvalonAiAccounts(environment);
  return (
    <SettingsPageContainer>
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
