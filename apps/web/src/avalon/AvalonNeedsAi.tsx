import { AVALON_CONNECT_AI } from "@t3tools/client-runtime/avalon/avalonIntro";
import { avalonLeadNoModel } from "@t3tools/client-runtime/avalon/avalonLeadPresentation";
import { makeAvalonNeedsAiHook } from "@t3tools/client-runtime/avalon/react/avalonFirstAgentHooks";
import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import { useMessages } from "gt-react";
import { BotIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "../components/ui/button";
import { cn } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useEnvironmentScope } from "../state/session";
import { avalonClient } from "./avalonClient";
import { avalonAiAccountsAtom } from "./avalonNavSpaces";
import { SPACE_RAISED } from "./space/surfaces";
import { useAvalonAgentModels } from "./useAvalonAgentModels";
import type { AvalonWorkTarget } from "./useAvalonWork";

const useAvalonNeedsAiHere = makeAvalonNeedsAiHook(avalonClient);

/** Whether the company's first agent waits for an AI account, and this person could add that agent. */
export function useAvalonNeedsAi(target: AvalonWorkTarget): boolean {
  const { checking, offered } = useAvalonAgentModels(target.environmentId);
  const canSignIn = useEnvironmentScope(target.environmentId, AuthProvidersManageScope);
  return useAvalonNeedsAiHere(target, { offered, checking: checking && canSignIn });
}

export const AVALON_CONNECT_ROW = cn(
  "flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl px-4 py-3",
  SPACE_RAISED,
);

/** What is missing before agents can reply, as one line: the button for who may connect one, who to ask for anyone else. */
export function AvalonConnectAiRow(props: {
  readonly target: AvalonWorkTarget;
  /** Closes what the line stands in, which would stay open behind the sign-in. */
  readonly onLeave?: () => void;
}) {
  const m = useMessages();
  const { environmentId, orgId } = props.target;
  const canSignIn = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  return (
    <section aria-label={m(AVALON_CONNECT_AI.action)} className={AVALON_CONNECT_ROW}>
      <BotIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <p className="min-w-0 flex-1 basis-48 text-sm text-pretty text-foreground">
        {m(canSignIn ? AVALON_CONNECT_AI.detail : avalonLeadNoModel(false).detail)}
      </p>
      {canSignIn ? (
        <Button
          size="sm"
          onClick={() => {
            props.onLeave?.();
            appAtomRegistry.set(avalonAiAccountsAtom, { environmentId, orgId });
          }}
        >
          {m(AVALON_CONNECT_AI.action)}
        </Button>
      ) : null}
    </section>
  );
}

/** That line while the company's first agent waits for an AI account, else `otherwise`. */
export function AvalonNeedsAiRow(props: {
  readonly target: AvalonWorkTarget;
  readonly onLeave?: () => void;
  readonly otherwise?: ReactNode;
}) {
  const { target, onLeave } = props;
  if (!useAvalonNeedsAi(target)) return props.otherwise ?? null;
  return <AvalonConnectAiRow target={target} {...(onLeave === undefined ? {} : { onLeave })} />;
}
