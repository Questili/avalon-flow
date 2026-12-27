import { accountCopy, useProviderAccount } from "@t3tools/client-runtime/avalon/providerAccount";
import { PROVIDER_DISPLAY_NAMES, type ServerProvider } from "@t3tools/contracts";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { useWindowDimensions, View } from "react-native";

import { ProviderIcon } from "../../../components/ProviderIcon";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListInputRow } from "../../../components/ui/ListInputRow";
import { cn } from "../../../lib/cn";
import { serverEnvironment } from "../../../state/server";
import type { SettingsTarget } from "../../settings/settings-environment-filter";

/** A provider that runs on an API key: how it stands, one button, and its fields only when asked for. */
export function AvalonKeyAccount(props: {
  readonly environment: SettingsTarget;
  readonly provider: ServerProvider;
  readonly divider: boolean;
  /** The provider's sign-in row stands right above and already names it. */
  readonly underSignIn: boolean;
}) {
  const { environment, provider } = props;
  const m = useMessages();
  const account = useProviderAccount(
    serverEnvironment,
    environment.environmentId,
    provider,
    environment.serverConfig.settings.providerInstances[provider.instanceId],
  );
  const { busy, configured, error, hasKey, installing, ready, run } = account;
  // Each saved change starts a new revision, which closes the fields it was typed in.
  const [openedAt, setOpenedAt] = useState<number | null>(null);
  const runs = provider.enabled && provider.installed;
  const open = runs && openedAt === account.revision;
  const stacked = useWindowDimensions().fontScale >= 1.5;

  const name = provider.displayName ?? PROVIDER_DISPLAY_NAMES[provider.driver] ?? provider.driver;
  const setUp = !provider.enabled
    ? { label: accountCopy.enable, act: "enable" as const }
    : provider.installed
      ? null
      : provider.setup?.canInstall
        ? {
            label: installing ? accountCopy.installing : accountCopy.install,
            act: "install" as const,
          }
        : null;
  const status = !provider.enabled
    ? null
    : !provider.installed
      ? provider.setup?.canInstall
        ? null
        : accountCopy.unavailable
      : ready
        ? accountCopy.ready
        : hasKey
          ? null
          : accountCopy.needsKey;
  const label = m(setUp?.label ?? accountCopy.key);

  return (
    <View className={props.divider ? "border-t border-border-subtle" : undefined}>
      <View
        className={cn(
          "min-h-16 gap-3 px-4 py-3",
          stacked ? "items-start" : "flex-row items-center",
        )}
      >
        <View className="min-w-0 shrink grow flex-row items-center gap-3">
          {props.underSignIn ? (
            <SymbolView name="key" size={20} tintColorClassName="accent-icon" />
          ) : (
            <ProviderIcon provider={provider.driver} iconUrl={provider.iconUrl} size={22} />
          )}
          <View className="min-w-0 shrink grow gap-0.5">
            <Text textRole="body" className="text-foreground" numberOfLines={1}>
              {props.underSignIn ? m(accountCopy.key) : name}
            </Text>
            {status === null ? null : (
              <Text textRole="footnote" className="text-foreground-muted">
                {m(status)}
              </Text>
            )}
          </View>
        </View>
        {setUp !== null || runs ? (
          <View className="shrink-0">
            <Button
              tone="outline"
              label={label}
              accessibilityLabel={`${label}, ${name}`}
              disabled={busy}
              onPress={() => {
                if (setUp !== null) void run(setUp.act);
                else setOpenedAt(open ? null : account.revision);
              }}
            />
          </View>
        ) : null}
      </View>
      {open ? (
        <>
          <ListInputRow
            label={m(accountCopy.key)}
            value={account.key}
            onChangeText={account.setKey}
            keyboard="verbatim"
            secret
            stored={hasKey}
            disabled={busy}
          />
          <ListInputRow
            label={m(accountCopy.url)}
            value={account.url}
            onChangeText={account.setEndpoint}
            keyboard="url"
            disabled={busy}
          />
          <View className="flex-row flex-wrap gap-2 px-4 py-3">
            <Button
              tone="primary"
              label={m(accountCopy.save)}
              disabled={!account.canSave}
              onPress={() => void run("save")}
            />
            {hasKey ? (
              <Button
                tone="outline"
                label={m(accountCopy.remove)}
                disabled={busy}
                onPress={() => void run("remove")}
              />
            ) : null}
          </View>
        </>
      ) : null}
      {runs && configured && !ready ? (
        <ListActionRow
          icon="arrow.clockwise"
          label={m(accountCopy.connect)}
          disabled={busy}
          onPress={() => void run("connect")}
        />
      ) : null}
      {error || account.installMessage ? (
        <Text textRole="footnote" className="px-4 pb-3 text-foreground-muted">
          {error ? m(error) : account.installMessage}
        </Text>
      ) : null}
    </View>
  );
}
