import { KIN_RETRY } from "@t3tools/client-runtime/kin/kinAnswers";
import { KIN_CONNECT_AI } from "@t3tools/client-runtime/kin/kinIntro";
import {
  KIN_CHIEF_OF_STAFF,
  kinLeadNoModel,
} from "@t3tools/client-runtime/kin/kinLeadPresentation";
import {
  makeKinFirstAgentHook,
  type KinFirstAgent,
} from "@t3tools/client-runtime/kin/react/kinFirstAgentHooks";
import { AuthProvidersManageScope, type EnvironmentId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useMessages } from "gt-react";

import { Button } from "../components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../components/ui/empty";
import { useEnvironmentScope } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";
import { useKinAgentModels } from "./KinAgentModelPicker";
import { kinClient, refreshKinAgents } from "./kinClient";
import { KinLoadingLine } from "./KinPageLine";
import { useKinOpenChat } from "./useKinOpenChat";
import type { KinWorkTarget } from "./useKinWork";

const useKinFirstAgentHere = makeKinFirstAgentHook({ kinClient, refreshKinAgents, useAtomCommand });

/** A new company's first agent on its way, and its chat opened once it is there. */
export function useKinFirstAgent(target: KinWorkTarget): KinFirstAgent | null {
  const openChat = useKinOpenChat();
  const { checking, offered, withMediumEffort } = useKinAgentModels(target.environmentId);
  // The host tells a session that can't sign accounts in of none, so there is no answer to wait for.
  const canSignIn = useEnvironmentScope(target.environmentId, AuthProvidersManageScope);
  return useKinFirstAgentHere(
    target,
    { offered, withMediumEffort, checking: checking && canSignIn },
    (chatId) => openChat(target.environmentId, target.orgId, chatId),
  );
}

/** An agent's empty chat, or the place it will be, while no AI account can answer. */
export function KinConnectAi(props: {
  readonly environmentId: EnvironmentId;
  readonly agentName: string;
}) {
  const m = useMessages();
  const navigate = useNavigate();
  const canSignIn = useEnvironmentScope(props.environmentId, AuthProvidersManageScope);
  return (
    <Empty size="compact">
      <EmptyHeader>
        <EmptyTitle>{props.agentName}</EmptyTitle>
        <EmptyDescription>
          {m(canSignIn ? KIN_CONNECT_AI.detail : kinLeadNoModel(false).detail)}
        </EmptyDescription>
      </EmptyHeader>
      {canSignIn ? (
        <Button
          size="sm"
          onClick={() =>
            void navigate({
              to: "/settings/providers",
              search: { environmentId: props.environmentId },
            })
          }
        >
          {m(KIN_CONNECT_AI.action)}
        </Button>
      ) : null}
    </Empty>
  );
}

export function KinFirstAgentLine(props: {
  readonly environmentId: EnvironmentId;
  readonly first: KinFirstAgent;
}) {
  const m = useMessages();
  const { first } = props;
  if (first._tag === "account")
    return <KinConnectAi environmentId={props.environmentId} agentName={KIN_CHIEF_OF_STAFF.name} />;
  if (first._tag === "making") return <KinLoadingLine />;
  return (
    <Empty size="compact">
      <EmptyHeader>
        <EmptyTitle>{first.problem}</EmptyTitle>
      </EmptyHeader>
      <Button size="sm" variant="outline" onClick={first.retry}>
        {m(KIN_RETRY)}
      </Button>
    </Empty>
  );
}
