import { accountCopy, useProviderAccount } from "@t3tools/client-runtime/avalon/providerAccount";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerProvider } from "@t3tools/contracts/server";
import { useMessages } from "gt-react";

import { SettingsRow } from "../../components/settings/settingsLayout";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { ensureLocalApi } from "../../localApi";
import { serverEnvironment } from "../../state/server";
import { useAvalonFormDiscard } from "../AvalonFormDiscard";

export function ProviderKeyForm({
  provider,
  environmentId,
  environmentLabel,
  title,
  readOnly,
}: {
  readonly provider: ServerProvider;
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly title?: string;
  readonly readOnly: boolean;
}) {
  const m = useMessages();
  const settings = useEnvironmentSettings(environmentId);
  const account = useProviderAccount(
    serverEnvironment,
    environmentId,
    provider,
    settings.providerInstances[provider.instanceId],
  );
  const { configured, ready, key, url, setKey, setEndpoint, busy, error, run } = account;
  const discard = useAvalonFormDiscard(account.typed, account.reset, { saving: account.saving });
  return (
    <SettingsRow
      title={title ?? m(accountCopy.key)}
      description={
        configured
          ? ready
            ? m(accountCopy.ready)
            : provider.message
          : provider.setup?.apiKey === "required"
            ? m(accountCopy.needsKey)
            : undefined
      }
    >
      {!readOnly ? (
        <form
          className="grid gap-2 py-2 text-sm"
          onSubmit={(event) => {
            event.preventDefault();
            void run("save");
          }}
        >
          <Input
            size="sm"
            type="password"
            autoComplete="off"
            aria-label={m(accountCopy.key)}
            placeholder={account.hasKey ? "••••••••" : m(accountCopy.key)}
            value={key}
            disabled={busy}
            maxLength={16384}
            onChange={(event) => setKey(event.target.value)}
          />
          <Input
            size="sm"
            type="url"
            dir="ltr"
            autoComplete="off"
            aria-label={m(accountCopy.url)}
            placeholder={m(accountCopy.url)}
            value={url}
            disabled={busy}
            maxLength={2048}
            onChange={(event) => setEndpoint(event.target.value)}
          />
          {discard.ask}
          {error ? (
            <p role="alert" className="text-xs text-destructive">
              {m(error)}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="outline" size="sm" disabled={!account.canSave}>
              {m(accountCopy.save)}
            </Button>
            {account.hasKey ? (
              <Button
                type="button"
                variant="destructive-outline"
                size="sm"
                disabled={busy}
                onClick={() => {
                  const { title, message } = account.removeAsk(m, environmentLabel);
                  void account.removeIf(
                    ensureLocalApi().dialogs.confirm(`${title}\n${message}`, {
                      variant: "destructive",
                    }),
                  );
                }}
              >
                {m(accountCopy.remove)}
              </Button>
            ) : null}
            {configured && !ready ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => void run("connect")}
              >
                {m(accountCopy.connect)}
              </Button>
            ) : null}
          </div>
        </form>
      ) : null}
    </SettingsRow>
  );
}
