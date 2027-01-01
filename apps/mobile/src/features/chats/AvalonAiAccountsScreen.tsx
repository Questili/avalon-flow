import { useAtomValue } from "@effect/atom-react";
import { useIsFocused, useNavigation } from "@react-navigation/native";
import { AVALON_CONNECT_AI } from "@t3tools/client-runtime/avalon/avalonIntro";
import { canManageProviderAccount } from "@t3tools/client-runtime/provider-instance-settings";
import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import { avalonAgentDriverAllowed } from "@t3tools/contracts/avalonProviders";
import { isManagedDriverAllowed } from "@t3tools/contracts/managedPolicy";
import type { ServerProvider } from "@t3tools/contracts/server";
import { T, useGT, useMessages } from "gt-react-native";
import { Fragment, useEffect, useRef } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { avalonOnlyProviders } from "../../lib/avalonOnlyProviders";
import { environmentPresentations } from "../../state/presentation";
import { useEnvironmentsWithScope } from "../../state/session";
import { Notice } from "../../components/ui/Notice";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { SettingsSection } from "../settings/components/SettingsSection";
import {
  useSettingsEnvironmentFilter,
  type SettingsTarget,
} from "../settings/settings-environment-filter";
import { useAvalonAgentModelOptions } from "./AvalonAgentModelRow";
import { AvalonSignInNotice } from "./components/AvalonKeyAccount";
import { AvalonProviderAccount } from "./components/AvalonProviderAccount";
import { AvalonScrollView } from "./components/AvalonScrollView";
import { useAvalonSpaceAskWaits } from "./engine/useEngineBuild";

/** Settings → AI accounts in an Avalon-only app: sign-in and API keys, without T3's provider pages. */
export function AvalonAiAccountsScreen() {
  const gt = useGT();
  const { selectedTargets, configPending } = useSettingsEnvironmentFilter();
  const permitted = useEnvironmentsWithScope(selectedTargets, AuthProvidersManageScope);
  const providersByEnvironment = useAtomValue(environmentPresentations.providersByEnvironmentAtom);
  return (
    <SettingsScreen title={gt`AI accounts`}>
      <AvalonScrollView
        automaticallyAdjustKeyboardInsets
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: 36 }}
      >
        {selectedTargets.length === 0 ? (
          <Text className="text-foreground-muted">
            {configPending ? <T>Loading…</T> : <T>Select a connected environment.</T>}
          </Text>
        ) : (
          selectedTargets.map((environment) =>
            permitted.has(environment.environmentId) ? (
              <EnvironmentAccounts
                key={environment.environmentId}
                environment={environment}
                providers={providersByEnvironment.get(environment.environmentId) ?? []}
              />
            ) : (
              <SettingsSection key={environment.environmentId} title={environment.label}>
                <View className="gap-1 p-4">
                  <Text className="text-base text-foreground">
                    <T>Limited permissions</T>
                  </Text>
                  <Text className="text-sm text-foreground-muted">
                    {gt`This session can view ${{ environment: environment.label }}'s providers but can't change their settings.`}
                  </Text>
                </View>
              </SettingsSection>
            ),
          )
        )}
      </AvalonScrollView>
    </SettingsScreen>
  );
}

/** Goes back to where the person came from once the first account here can answer. */
function useBackOnceConnected(environmentId: SettingsTarget["environmentId"]) {
  const navigation = useNavigation();
  const focused = useIsFocused();
  const { checking, modelOptions } = useAvalonAgentModelOptions(environmentId);
  const connected = modelOptions.length > 0;
  const hadNone = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the provider's own page finishes the sign-in, so only the host's list says when to go back
  useEffect(() => {
    if (!connected) {
      if (!checking) hadNone.current = true;
      return;
    }
    if (!hadNone.current || !focused) return;
    hadNone.current = false;
    if (navigation.canGoBack()) navigation.goBack();
  }, [checking, connected, focused, navigation]);
  return connected;
}

function EnvironmentAccounts(props: {
  readonly environment: SettingsTarget;
  readonly providers: ReadonlyArray<ServerProvider>;
}) {
  const { environment } = props;
  const m = useMessages();
  const connected = useBackOnceConnected(environment.environmentId);
  const waits = useAvalonSpaceAskWaits(environment.environmentId);
  const { managedPolicy, settings } = environment.serverConfig;
  const keysOnly = managedPolicy?.limits?.apiKeyOnly === true;
  const accounts = avalonOnlyProviders(props.providers, settings.avalonNonClaudeAgents).filter(
    (provider) =>
      isManagedDriverAllowed(managedPolicy, provider.driver) &&
      (Boolean(provider.setup?.apiKey) ||
        canManageProviderAccount(provider) ||
        (keysOnly && avalonAgentDriverAllowed(provider.driver, true))),
  );
  if (accounts.length === 0) {
    return (
      <SettingsSection title={environment.label}>
        <Text className="p-4 text-foreground-muted">
          <T>Configure a provider with in-app sign-in in web or desktop Settings.</T>
        </Text>
      </SettingsSection>
    );
  }
  return (
    <Fragment>
      {waits && !connected ? <Notice message={m(AVALON_CONNECT_AI.waits)} /> : null}
      <AvalonSignInNotice show />
      {accounts.map((provider, index) => (
        <AvalonProviderAccount
          key={provider.instanceId}
          environment={environment}
          provider={provider}
          title={index === 0 ? environment.label : ""}
          always
        />
      ))}
    </Fragment>
  );
}
