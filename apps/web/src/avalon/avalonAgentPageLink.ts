import { useAtomValue } from "@effect/atom-react";
import { avalonManagedAgents } from "@t3tools/client-runtime/avalon/avalonAgentRetire";
import type { AvalonAgentId, AvalonChatId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonManagedLead } from "@t3tools/contracts/avalonLead";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useNavigate, useParams, useRouter } from "@tanstack/react-router";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { avalonClient } from "./avalonClient";
import { withAvalonAgentPage } from "./avalonPlaces";
import { openAvalonSettings } from "./avalonSettingsAddress";

export interface AvalonAgentPageTarget {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
}

/**
 * Opens an agent's page at its own address: over the Avalon page the person is on, or from outside
 * Avalon (the command palette) over the agent's own chat, or in Settings when there is no chat yet.
 */
export function useOpenAvalonAgentPage() {
  const navigate = useNavigate();
  const { history } = useRouter();
  const params = useParams({ strict: false });
  return (target: AvalonAgentPageTarget & { readonly chatId: AvalonChatId | undefined }) =>
    params.environmentId === target.environmentId && params.orgId === target.orgId
      ? navigate({ to: ".", search: (prev) => withAvalonAgentPage(prev, target.agentId) })
      : target.chatId === undefined
        ? openAvalonSettings(history, "agents", { open: target.agentId })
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

const NO_AGENTS: ReadonlyArray<AvalonManagedLead> = [];
const noAgentsAtom = Atom.make(NO_AGENTS).pipe(Atom.withLabel("avalon:no-agents"));
const agentsOf = Atom.family((key: string) => {
  const [environmentId, orgId] = key.split("\n") as [EnvironmentId, AvalonOrgId];
  return Atom.make((get) => {
    const read = get(avalonClient.leads({ environmentId, input: { orgId } }));
    return Option.match(AsyncResult.value(read), {
      onNone: () => NO_AGENTS,
      onSome: avalonManagedAgents,
    });
  }).pipe(Atom.withLabel("avalon:palette-agents"));
});

/** The owner-level viewer's agents, for the command palette; none for anyone else. */
export function useAvalonPaletteAgents(
  target: { readonly environmentId: EnvironmentId; readonly orgId: AvalonOrgId } | null,
  ownerLevel: boolean,
): ReadonlyArray<AvalonManagedLead> {
  return useAtomValue(
    target === null || !ownerLevel
      ? noAgentsAtom
      : agentsOf(`${target.environmentId}\n${target.orgId}`),
  );
}
