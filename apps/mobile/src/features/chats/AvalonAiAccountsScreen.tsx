import { useAtomValue } from "@effect/atom-react";
import { useIsFocused, useNavigation } from "@react-navigation/native";
import { AVALON_CONNECT_AI } from "@t3tools/client-runtime/avalon/avalonIntro";
import { canManageProviderAccount } from "@t3tools/client-runtime/provider-instance-settings";
import { isProviderSignInActive } from "@t3tools/client-runtime/provider-sign-in";
import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import { AVALON_PROVIDER_KEY, avalonAgentDriverAllowed } from "@t3tools/contracts/avalonProviders";
import { isManagedDriverAllowed } from "@t3tools/contracts/managedPolicy";
import type { ServerProvider } from "@t3tools/contracts/server";
import { T, useGT, useMessages } from "gt-react-native";
import { Fragment, useEffect, useEffectEvent, useRef, type ComponentProps } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { avalonOnlyProviders } from "../../lib/avalonOnlyProviders";
import { environmentPresentations } from "../../state/presentation";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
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

/**
 * Goes back to where the person came from once the first account they sign in on this visit can
 * answer. One that is turned on again or recovers by itself leaves them here.
 */
function useBackOnceConnected(environmentId: SettingsTarget["environmentId"]) {
  const navigation = useNavigation();
  const focused = useIsFocused();
  const { modelOptions } = useAvalonAgentModelOptions(environmentId);
  const connected = modelOptions.length > 0;
  const connectedBefore = useRef(connected);
  const signedInHere = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the provider's own page finishes the sign-in, so only the host's list says when to go back
  useEffect(() => {
    connectedBefore.current = connected;
    if (!connected || !signedInHere.current || !focused) return;
    signedInHere.current = false;
    if (navigation.canGoBack()) navigation.goBack();
  }, [connected, focused, navigation]);
  return {
    connected,
    /** A sign-in or a first key under way here, or one that came to nothing. */
    onSignIn: (underWay: boolean) => {
      signedInHere.current = underWay && !connectedBefore.current;
    },
  };
}

/** One account, telling the screen when it is being signed in. */
function Account(
  props: ComponentProps<typeof AvalonProviderAccount> & {
    readonly environment: SettingsTarget;
    readonly onSignIn: (underWay: boolean) => void;
  },
) {
  const { onSignIn, ...account } = props;
  const { environment, provider } = account;
  const { instanceId } = provider;
  const auth = useEnvironmentQuery(
    provider.setup?.canAuthenticate === true
      ? serverEnvironment.providerAuthState({
          environmentId: environment.environmentId,
          input: { instanceId },
        })
      : null,
  ).data;
  const active = isProviderSignInActive(auth);
  const ended = auth?.phase === "failed" || auth?.phase === "cancelled";
  const hasKey =
    environment.serverConfig.settings.providerInstances[instanceId]?.environment?.some(
      ({ name }) => name === AVALON_PROVIDER_KEY,
    ) === true;
  const hadKey = useRef(hasKey);
  const tell = useEffectEvent(onSignIn);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the sign-in runs on the host and the provider's own page, so only its state says one was started or stopped
  useEffect(() => {
    if (active) tell(true);
    else if (ended) tell(false);
  }, [active, ended]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a saved key shows only in the host's settings
  useEffect(() => {
    if (hasKey && !hadKey.current) tell(true);
    hadKey.current = hasKey;
  }, [hasKey]);
  return <AvalonProviderAccount {...account} />;
}

function EnvironmentAccounts(props: {
  readonly environment: SettingsTarget;
  readonly providers: ReadonlyArray<ServerProvider>;
}) {
  const { environment } = props;
  const m = useMessages();
  const { connected, onSignIn } = useBackOnceConnected(environment.environmentId);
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
        <Account
          key={provider.instanceId}
          onSignIn={onSignIn}
          environment={environment}
          provider={provider}
          title={index === 0 ? environment.label : ""}
          always
        />
      ))}
    </Fragment>
  );
}
