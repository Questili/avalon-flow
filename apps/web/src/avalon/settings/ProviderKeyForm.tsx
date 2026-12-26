import { accountCopy, useProviderAccount } from "@t3tools/client-runtime/avalon/providerAccount";
import type { EnvironmentId, ServerProvider } from "@t3tools/contracts";
import { useMessages } from "gt-react";

import { SettingsRow } from "../../components/settings/settingsLayout";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { serverEnvironment } from "../../state/server";

export function ProviderKeyForm({
  provider,
  environmentId,
  title,
  readOnly,
}: {
  readonly provider: ServerProvider;
  readonly environmentId: EnvironmentId;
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
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => void run("remove")}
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
