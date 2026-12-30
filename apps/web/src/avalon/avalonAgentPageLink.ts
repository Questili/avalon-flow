import { useAtomValue } from "@effect/atom-react";
import type { AvalonAgentId, AvalonChatId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonLeadProfile } from "@t3tools/contracts/avalonLead";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useNavigate, useParams } from "@tanstack/react-router";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { avalonClient } from "./avalonClient";
import { withAvalonAgentPage } from "./avalonPlaces";

export interface AvalonAgentPageTarget {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
}

/**
 * Opens an agent's page at its own address: over the Avalon page the person is on, or from outside
 * Avalon (Settings, the command palette) over the agent's own chat.
 */
export function useOpenAvalonAgentPage() {
  const navigate = useNavigate();
  const params = useParams({ strict: false });
  return (target: AvalonAgentPageTarget & { readonly chatId: AvalonChatId }) =>
    params.environmentId === target.environmentId && params.orgId === target.orgId
      ? navigate({ to: ".", search: (prev) => withAvalonAgentPage(prev, target.agentId) })
      : navigate({
          to: "/avalon/$environmentId/$orgId/$chatId",
          params: {
            environmentId: target.environmentId,
            orgId: target.orgId,
            chatId: target.chatId,
          },
          search: { agent: target.agentId },
        });
}

const NO_AGENTS: ReadonlyArray<AvalonLeadProfile> = [];
const noAgentsAtom = Atom.make(NO_AGENTS).pipe(Atom.withLabel("avalon:no-agents"));
const agentsOf = Atom.family((key: string) => {
  const [environmentId, orgId] = key.split("\n") as [EnvironmentId, AvalonOrgId];
  return Atom.make(
    (get) =>
      Option.getOrNull(
        AsyncResult.value(get(avalonClient.leads({ environmentId, input: { orgId } }))),
      )?.leads ?? NO_AGENTS,
  ).pipe(Atom.withLabel("avalon:palette-agents"));
});

/** The owner-level viewer's agents, for the command palette; none for anyone else. */
export function useAvalonPaletteAgents(
  target: { readonly environmentId: EnvironmentId; readonly orgId: AvalonOrgId } | null,
  ownerLevel: boolean,
): ReadonlyArray<AvalonLeadProfile> {
  return useAtomValue(
    target === null || !ownerLevel
      ? noAgentsAtom
      : agentsOf(`${target.environmentId}\n${target.orgId}`),
  );
}
