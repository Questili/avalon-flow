import {
  AVALON_PROVIDER_KEY,
  AVALON_PROVIDER_URL,
  validProviderBaseUrl,
} from "@t3tools/contracts/avalonProviders";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  ProviderInstanceConfig,
  ProviderInstanceMutation,
} from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { type M, msg } from "gt-i18n";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useContext, useState } from "react";
import { runAtomCommand } from "../state/runtime.ts";
import type { createServerEnvironmentAtoms } from "../state/server.ts";

const noInstall = Atom.make(null);

export const accountCopy = {
  key: msg("API key"),
  url: msg("Custom base URL (optional)"),
  fenced: msg("Use an HTTPS URL with a public domain name on port 443."),
  invalid: msg("Enter an HTTPS URL without credentials, a query or a fragment."),
  replace: msg("Enter the API key again to change the endpoint."),
  change: msg("Change API key"),
  remove: msg("Remove API key"),
  removeAsk: msg("Remove API key?"),
  removeSays: (environment: string) =>
    msg`The saved key is permanently removed from ${{ environment }}, and running chats and threads that use it stop. To use it again, you'll need to paste it.`,
  needsKey: msg("Needs key"),
  ready: msg("Ready"),
  save: msg("Save"),
  install: msg("Install"),
  installing: msg("Installing…"),
  unavailable: msg("Automatic installation is unavailable on this host."),
  enable: msg("Turn on"),
  connect: msg("Load models"),
  failed: msg("Could not update this provider."),
};

/** What to ask before a saved key is removed. */
const removeAsk = (m: M, environment: string) => ({
  title: m(accountCopy.removeAsk),
  message: m(accountCopy.removeSays(environment)),
  confirmTitle: m(accountCopy.remove),
  destructive: true,
});

function providerAccount(provider: ServerProvider, saved: ProviderInstanceConfig | undefined) {
  const instance = saved ?? { driver: provider.driver };
  const environment = instance.environment ?? [];
  const hasKey = environment.some(({ name }) => name === AVALON_PROVIDER_KEY);
  const url = environment.find(({ name }) => name === AVALON_PROVIDER_URL)?.value;
  const baseUrl = typeof url === "string" ? url : "";
  const mutation = (next: ProviderInstanceConfig): ProviderInstanceMutation => ({
    operation: "upsert",
    instanceId: provider.instanceId,
    instance: next,
  });
  const fields = instance.config;
  return {
    hasKey,
    baseUrl,
    enable: () =>
      mutation({
        ...instance,
        enabled: true,
        ...(fields && typeof fields === "object" && "enabled" in fields
          ? { config: { ...fields, enabled: true } }
          : {}),
      }),
    validate: (key: string, endpoint: string) =>
      provider.setup?.fenced && !validProviderBaseUrl(endpoint.trim(), true)
        ? accountCopy.fenced
        : !validProviderBaseUrl(endpoint.trim())
          ? accountCopy.invalid
          : !key.trim() && baseUrl !== endpoint.trim()
            ? accountCopy.replace
            : null,
    save: (key: string, endpoint: string) =>
      mutation({
        ...instance,
        environment: [
          ...environment.filter(
            ({ name }) => name !== AVALON_PROVIDER_KEY && name !== AVALON_PROVIDER_URL,
          ),
          ...(key.trim()
            ? [{ name: AVALON_PROVIDER_KEY, value: key.trim(), sensitive: true }]
            : []),
          ...(endpoint.trim()
            ? [{ name: AVALON_PROVIDER_URL, value: endpoint.trim(), sensitive: false }]
            : []),
        ],
      }),
  };
}

type AccountServer = Pick<
  ReturnType<typeof createServerEnvironmentAtoms>,
  "startProviderInstall" | "mutateProviderInstance" | "refreshProviders" | "providerInstallState"
>;

type AccountAction = "enable" | "install" | "save" | "remove" | "connect";

export function useProviderAccount(
  server: AccountServer,
  environmentId: EnvironmentId,
  provider: ServerProvider,
  saved: ProviderInstanceConfig | undefined,
) {
  const registry = useContext(RegistryContext);
  const account = providerAccount(provider, saved);
  const [key, setKey] = useState("");
  const [endpoint, setEndpoint] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [running, setRunning] = useState<AccountAction | null>(null);
  const busy = running !== null;
  const saving = running === "save" || running === "remove";
  const [failed, setFailed] = useState(false);
  const url = endpoint ?? account.baseUrl;
  const invalid = account.validate(key, url);
  const target = { environmentId, input: { instanceId: provider.instanceId } };
  const installation = useAtomValue(
    provider.enabled && !provider.installed && provider.setup?.canInstall
      ? server.providerInstallState(target)
      : noInstall,
  );
  const state = installation && AsyncResult.getOrElse(installation, () => null);
  const installing =
    state?.phase === "downloading" || state?.phase === "extracting" || state?.phase === "verifying";
  const options = { reportFailure: false, reportDefect: false };
  const ready = provider.status === "ready" && provider.auth.status === "authenticated";
  const configured = provider.setup?.apiKey === "configured";
  async function run(action: AccountAction) {
    if (busy || installing || (action === "save" && (invalid || !key.trim()))) return;
    setRunning(action);
    setFailed(false);
    const result =
      action === "install"
        ? await runAtomCommand(registry, server.startProviderInstall, target, options)
        : action === "connect"
          ? await runAtomCommand(
              registry,
              server.refreshProviders,
              { environmentId, input: { ...target.input, refreshModels: true } },
              options,
            )
          : await runAtomCommand(
              registry,
              server.mutateProviderInstance,
              {
                environmentId,
                input: {
                  patch: {},
                  providerInstanceMutation:
                    action === "enable"
                      ? account.enable()
                      : action === "remove"
                        ? account.save("", "")
                        : account.save(key, url),
                },
              },
              options,
            );
    if (result._tag !== "Success") setFailed(true);
    else if (action === "save" || action === "remove") {
      setKey("");
      setEndpoint(null);
      setRevision((value) => value + 1);
    }
    setRunning(null);
  }
  return {
    key,
    setKey,
    url,
    setEndpoint,
    revision,
    run,
    removeAsk,
    removeIf: async (confirmed: Promise<boolean>) => {
      if (await confirmed) await run("remove");
    },
    ready,
    configured,
    hasKey: account.hasKey,
    busy: busy || installing,
    /** A save or remove is running; nothing else touches what is typed. */
    saving,
    installing,
    installMessage: state?.message,
    /** Something typed here isn't saved. */
    typed: key.trim() !== "" || (endpoint !== null && endpoint.trim() !== account.baseUrl),
    reset: () => {
      setKey("");
      setEndpoint(null);
    },
    canSave: !invalid && !!key.trim() && !busy,
    error: invalid ?? (failed || installation?._tag === "Failure" ? accountCopy.failed : null),
  };
}
