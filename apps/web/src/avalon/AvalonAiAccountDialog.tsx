import { useAtomValue } from "@effect/atom-react";
import { AVALON_CONNECT_AI } from "@t3tools/client-runtime/avalon/avalonIntro";
import { AVALON_MODEL_COST } from "@t3tools/client-runtime/avalon/avalonModelCost";
import type { EnvironmentPresentation } from "../state/environments";
import { useGT, useMessages } from "gt-react";
import { useEffect, useRef } from "react";

import { ProviderAuthenticationSection } from "../components/settings/ProviderAuthenticationSection";
import { SettingsGroup } from "../components/settings/SettingsGroup";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useEnvironment } from "../state/environments";
import { useAvalonModalCloseGuardHost } from "./AvalonRouteModalGuard";
import { avalonAiAccountsAtom } from "./avalonNavSpaces";
import { avalonAiAccountName, useAvalonAiAccounts } from "./settings/AvalonProvidersPage";
import { useAvalonAgentModels } from "./useAvalonAgentModels";

const close = () => appAtomRegistry.set(avalonAiAccountsAtom, null);

/** Signs in the first AI account: who there is, and Sign in. It goes once one can answer. */
export function AvalonAiAccountDialog() {
  const at = useAtomValue(avalonAiAccountsAtom);
  const environment = useEnvironment(at?.environmentId ?? null);
  return environment === null ? null : <AiAccounts environment={environment} />;
}

function AiAccounts({ environment }: { readonly environment: EnvironmentPresentation }) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId } = environment;
  const { loaded, readOnly, shown } = useAvalonAiAccounts(environment);
  const ready = shown.filter(
    (one) => (one.setup?.apiKey || one.setup?.canAuthenticate) && one.enabled && one.installed,
  );
  const connected = useAvalonAgentModels(environmentId).offered.length > 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the provider's own page finishes the sign-in, so only the host's list says when to go on
  useEffect(() => {
    if (connected) close();
  }, [connected]);
  const popup = useRef<HTMLDivElement>(null);
  const guard = useAvalonModalCloseGuardHost(popup, (open) => open || close());
  return (
    <Dialog
      open
      onOpenChange={(open, details) => {
        if (!open && !guard.holds(details)) close();
      }}
    >
      <DialogPopup ref={popup} className="max-w-md" data-avalon-ai-accounts="">
        <DialogHeader>
          <DialogTitle>{m(AVALON_CONNECT_AI.action)}</DialogTitle>
          {loaded ? (
            <DialogDescription>
              {ready.length === 0
                ? gt`Ask whoever runs ${{ environment: environment.label }} to set up an AI account there.`
                : gt`Your agents run on your own AI account. Sign in to one.`}
            </DialogDescription>
          ) : null}
        </DialogHeader>
        <DialogPanel>
          {ready.length > 0 ? (
            <p className="mb-3 text-xs text-muted-foreground">{m(AVALON_MODEL_COST.signIns)}</p>
          ) : null}
          <SettingsGroup variant="plain" className="-mx-3 sm:-mx-4">
            {guard.provide(
              ready.map((provider) => (
                <ProviderAuthenticationSection
                  key={provider.instanceId}
                  title={avalonAiAccountName(provider)}
                  environmentId={environmentId}
                  environmentLabel={environment.label}
                  instanceId={provider.instanceId}
                  provider={provider}
                  readOnly={readOnly}
                />
              )),
            )}
          </SettingsGroup>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
