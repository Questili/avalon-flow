import { useAtomValue } from "@effect/atom-react";
import { accountCopy, useProviderAccount } from "@t3tools/client-runtime/avalon/providerAccount";
import { avalonAgentDriverAllowed } from "@t3tools/contracts/avalonProviders";
import type { ComponentProps } from "react";

import { useMessages } from "../../i18n/messages.ts";
import { serverEnvironment } from "../../state/server.ts";
import { confirmAlert } from "../../ui/uikit.ts";
import { ActionRow, FieldRow, Note } from "./controls.tsx";
import { ProviderAccount, ProviderSignInKeySection } from "./ProvidersScreen.tsx";

type Props = ComponentProps<typeof ProviderAccount>;

/**
 * T3's sign-in for one provider, with the API key Avalon Flow keeps for it. A host that takes
 * API keys only never offers the sign-in.
 */
export function AvalonProviderAccount(props: Props) {
  const { provider } = props;
  const config = useAtomValue(serverEnvironment.configValueAtom(props.environmentId));
  const keyOnly =
    config?.managedPolicy?.limits?.apiKeyOnly === true &&
    avalonAgentDriverAllowed(provider.driver, true);
  if (!provider.setup?.apiKey && !keyOnly) return <ProviderAccount {...props} />;
  const signInKey = { row: <KeyAccount key="avalon-key" {...props} />, footer: undefined };
  return !keyOnly &&
    provider.enabled &&
    provider.installed &&
    provider.setup?.canAuthenticate === true ? (
    <ProviderAccount {...props} signInKey={signInKey} />
  ) : (
    <ProviderSignInKeySection signInKey={signInKey} title={props.title} />
  );
}

function KeyAccount({ environmentId, environmentLabel, provider }: Props) {
  const m = useMessages();
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const account = useProviderAccount(
    serverEnvironment,
    environmentId,
    provider,
    config?.settings.providerInstances[provider.instanceId],
  );
  const { run, busy, error, configured, ready, installing } = account;

  return (
    <>
      {!provider.enabled ? (
        <ActionRow
          icon="power"
          title={m(accountCopy.enable)}
          disabled={busy}
          onPress={() => void run("enable")}
        />
      ) : !provider.installed ? (
        provider.setup?.canInstall ? (
          <ActionRow
            icon="arrow.down.circle"
            title={m(installing ? accountCopy.installing : accountCopy.install)}
            disabled={busy}
            onPress={() => void run("install")}
          />
        ) : (
          <Note>{m(accountCopy.unavailable)}</Note>
        )
      ) : (
        <>
          <FieldRow
            key={account.revision}
            secret
            stored={account.hasKey}
            label={m(accountCopy.key)}
            defaultValue=""
            disabled={busy}
            onChange={account.setKey}
          />
          <FieldRow
            key={`url-${account.revision}`}
            verbatim
            placeholder={m(accountCopy.url)}
            defaultValue={account.url}
            disabled={busy}
            onChange={account.setEndpoint}
          />
          <ActionRow
            icon="checkmark"
            title={m(accountCopy.save)}
            disabled={!account.canSave}
            onPress={() => void run("save")}
          />
          {account.hasKey ? (
            <ActionRow
              icon="trash"
              title={m(accountCopy.remove)}
              destructive
              disabled={busy}
              onPress={() =>
                void account.removeIf(confirmAlert(account.removeAsk(m, environmentLabel)))
              }
            />
          ) : null}
          {configured && !ready ? (
            <ActionRow
              icon="arrow.clockwise"
              title={m(accountCopy.connect)}
              disabled={busy}
              onPress={() => void run("connect")}
            />
          ) : null}
        </>
      )}
      {error || account.installMessage ? (
        <Note>{error ? m(error) : (account.installMessage ?? "")}</Note>
      ) : null}
    </>
  );
}
