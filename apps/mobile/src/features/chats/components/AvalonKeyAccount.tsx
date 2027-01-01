import { useAtomValue } from "@effect/atom-react";
import { AVALON_MODEL_COST } from "@t3tools/client-runtime/avalon/avalonModelCost";
import { accountCopy, useProviderAccount } from "@t3tools/client-runtime/avalon/providerAccount";
import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts/model";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { MenuAction } from "@react-native-menu/menu";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { ProviderIcon } from "../../../components/ProviderIcon";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import * as Dialog from "../../../components/ui/Dialog";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListInputRow } from "../../../components/ui/ListInputRow";
import { Menu } from "../../../components/ui/Menu";
import { cn } from "../../../lib/cn";
import { serverEnvironment } from "../../../state/server";
import type { SettingsTarget } from "../../settings/settings-environment-filter";
import { AvalonAccountButton } from "./AvalonAccountButton";
import { askAvalonDiscard, useAvalonAskBeforeDiscard } from "./AvalonWorkPieces";
import { avalonLines, useAvalonTextGrows, useAvalonTextStacks } from "./avalonTextGrows";

/** Shown above provider sign-in controls on the phone. */
export function AvalonSignInNotice({ show }: { readonly show: boolean }) {
  const m = useMessages();
  if (!show) return null;
  return (
    <Text className="px-4 pt-3 text-xs text-foreground-muted">{m(AVALON_MODEL_COST.signIns)}</Text>
  );
}

/** A provider that runs on an API key: how it stands, one button, and its fields only when asked for. */
export function AvalonKeyAccount(props: {
  readonly environment: Pick<SettingsTarget, "environmentId" | "label">;
  readonly provider: ServerProvider;
  /** The provider's sign-in row stands right above and already names it. */
  readonly underSignIn: boolean;
}) {
  const { environment, provider } = props;
  const gt = useGT();
  const m = useMessages();
  const saved = useAtomValue(
    serverEnvironment.configValueAtom(environment.environmentId),
    (config) => config?.settings.providerInstances[provider.instanceId],
  );
  const account = useProviderAccount(serverEnvironment, environment.environmentId, provider, saved);
  const { busy, configured, error, hasKey, installing, ready, run } = account;
  // Each saved change starts a new revision, which closes the fields it was typed in.
  const [openedAt, setOpenedAt] = useState<number | null>(null);
  const runs = provider.enabled && provider.installed;
  const open = runs && openedAt === account.revision;
  const stacked = useAvalonTextStacks();
  const grows = useAvalonTextGrows();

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
        : m(accountCopy.unavailable)
      : configured
        ? ready
          ? m(accountCopy.ready)
          : (provider.message ?? null)
        : provider.setup?.apiKey === "required" || !props.underSignIn
          ? m(accountCopy.needsKey)
          : null;
  const label = m(setUp?.label ?? accountCopy.key);
  const edit = () => setOpenedAt(account.revision);
  const typed = open && account.typed;
  useAvalonAskBeforeDiscard(typed && !account.saving);
  const close = () => {
    account.reset();
    setOpenedAt(null);
  };
  const remove = () => {
    const ask = account.removeAsk(m, environment.label);
    Dialog.alert(ask.title, ask.message, [
      { text: gt`Cancel`, style: "cancel" },
      { text: ask.confirmTitle, style: "destructive", onPress: () => void run("remove") },
    ]);
  };
  const keyActions: MenuAction[] = [
    { id: "change", title: m(accountCopy.change), image: "pencil" },
    {
      id: "remove",
      title: m(accountCopy.remove),
      image: "trash",
      attributes: { destructive: true },
    },
  ];
  const options = gt`${{ provider: name }} API key options`;

  return (
    <View>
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
            <Text textRole="body" className="text-foreground" numberOfLines={avalonLines(1, grows)}>
              {props.underSignIn ? m(accountCopy.key) : name}
            </Text>
            {status === null ? null : (
              <Text textRole="footnote" className="text-foreground-muted">
                {status}
              </Text>
            )}
          </View>
        </View>
        {open ? null : setUp === null && runs && hasKey ? (
          <Menu
            accessible
            accessibilityRole="button"
            accessibilityLabel={options}
            title={name}
            actions={keyActions}
            onPressAction={({ nativeEvent }) => {
              if (busy) return;
              if (nativeEvent.event === "change") edit();
              else if (nativeEvent.event === "remove") remove();
            }}
          >
            <AvalonAccountButton icon="ellipsis" accessibilityLabel={options} disabled={busy} />
          </Menu>
        ) : setUp !== null || runs ? (
          <AvalonAccountButton
            variant="pill"
            label={label}
            accessibilityLabel={`${label}, ${name}`}
            disabled={busy}
            onPress={() => {
              if (setUp !== null) void run(setUp.act);
              else edit();
            }}
          />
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
          <View className="flex-row flex-wrap justify-end gap-2 px-4 py-3">
            <Button
              size="compact"
              tone="outline"
              label={gt`Cancel`}
              disabled={busy}
              onPress={() => (typed ? askAvalonDiscard(close) : close())}
            />
            <Button
              size="compact"
              tone="primary"
              label={m(accountCopy.save)}
              disabled={!account.canSave}
              onPress={() => void run("save")}
            />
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
