import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_CONNECT_AI } from "@t3tools/client-runtime/avalon/avalonIntro";
import {
  AVALON_CHIEF_OF_STAFF,
  avalonLeadNoModel,
} from "@t3tools/client-runtime/avalon/avalonLeadPresentation";
import {
  makeAvalonFirstAgentHook,
  type AvalonFirstAgent,
} from "@t3tools/client-runtime/avalon/react/avalonFirstAgentHooks";
import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useMessages } from "gt-react";
import { BotIcon } from "lucide-react";

import { Button } from "../components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../components/ui/empty";
import { cn } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useEnvironmentScope } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";
import { useAvalonAgentModels } from "./useAvalonAgentModels";
import { avalonClient, refreshAvalonAgents } from "./avalonClient";
import { avalonAiAccountsAtom } from "./avalonNavSpaces";
import { AvalonLoadingLine } from "./AvalonPageLine";
import { SPACE_RAISED } from "./space/surfaces";
import { useAvalonOpenChat } from "./useAvalonOpenChat";
import type { AvalonWorkTarget } from "./useAvalonWork";

const useAvalonFirstAgentHere = makeAvalonFirstAgentHook({
  avalonClient,
  refreshAvalonAgents,
  useAtomCommand,
});

/** A new company's first agent on its way, and its chat opened once it is there. */
export function useAvalonFirstAgent(
  target: AvalonWorkTarget,
  /** Stays where the person is, who is choosing a Space and never asked for the chat. */
  quiet: boolean,
): AvalonFirstAgent | null {
  const openChat = useAvalonOpenChat();
  const { checking, offered, withMediumEffort } = useAvalonAgentModels(target.environmentId);
  // The host tells a session that can't sign accounts in of none, so there is no answer to wait for.
  const canSignIn = useEnvironmentScope(target.environmentId, AuthProvidersManageScope);
  return useAvalonFirstAgentHere(
    target,
    { offered, withMediumEffort, checking: checking && canSignIn },
    (chatId) => {
      if (!quiet) openChat(target.environmentId, target.orgId, chatId);
    },
  );
}

/** An agent's empty chat, or the place it will be, while no AI account can answer. */
export function AvalonConnectAi(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly agentName: string;
}) {
  const m = useMessages();
  const canSignIn = useEnvironmentScope(props.environmentId, AuthProvidersManageScope);
  return (
    <Empty size="compact">
      <EmptyHeader>
        <EmptyTitle>{props.agentName}</EmptyTitle>
        <EmptyDescription>
          {m(canSignIn ? AVALON_CONNECT_AI.detail : avalonLeadNoModel(false).detail)}
        </EmptyDescription>
      </EmptyHeader>
      {canSignIn ? (
        <Button
          size="sm"
          onClick={() =>
            appAtomRegistry.set(avalonAiAccountsAtom, {
              environmentId: props.environmentId,
              orgId: props.orgId,
            })
          }
        >
          {m(AVALON_CONNECT_AI.action)}
        </Button>
      ) : null}
    </Empty>
  );
}

/** The same as one line over Home, whose Spaces work without an AI account. */
export function AvalonFirstAgentRow(props: {
  readonly target: AvalonWorkTarget;
  readonly first: AvalonFirstAgent;
}) {
  const m = useMessages();
  const { target, first } = props;
  const canSignIn = useEnvironmentScope(target.environmentId, AuthProvidersManageScope);
  if (first._tag === "making") return <AvalonLoadingLine />;
  if (first._tag === "account" && !canSignIn) return null;
  return (
    <section
      aria-label={AVALON_CHIEF_OF_STAFF.name}
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl px-4 py-3",
        SPACE_RAISED,
      )}
    >
      <BotIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <p className="min-w-0 flex-1 basis-48 text-sm text-pretty text-foreground">
        {first._tag === "failed" ? first.problem : m(AVALON_CONNECT_AI.detail)}
      </p>
      {first._tag === "failed" ? (
        <Button size="sm" variant="outline" onClick={first.retry}>
          {m(AVALON_RETRY)}
        </Button>
      ) : (
        <Button size="sm" onClick={() => appAtomRegistry.set(avalonAiAccountsAtom, target)}>
          {m(AVALON_CONNECT_AI.action)}
        </Button>
      )}
    </section>
  );
}

export function AvalonFirstAgentLine(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly first: AvalonFirstAgent;
}) {
  const m = useMessages();
  const { first } = props;
  if (first._tag === "account")
    return (
      <AvalonConnectAi
        environmentId={props.environmentId}
        orgId={props.orgId}
        agentName={AVALON_CHIEF_OF_STAFF.name}
      />
    );
  if (first._tag === "making") return <AvalonLoadingLine />;
  return (
    <Empty size="compact">
      <EmptyHeader>
        <EmptyTitle>{first.problem}</EmptyTitle>
      </EmptyHeader>
      <Button size="sm" variant="outline" onClick={first.retry}>
        {m(AVALON_RETRY)}
      </Button>
    </Empty>
  );
}
