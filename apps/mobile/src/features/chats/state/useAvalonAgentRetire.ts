import {
  avalonRestoreProblem,
  avalonRetireCopy,
  avalonRetireProblem,
  avalonRetiredWhen,
} from "@t3tools/client-runtime/avalon/avalonAgentRetire";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AvalonAgentId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";

import * as Dialog from "../../../components/ui/Dialog";
import { useAtomCommand } from "../../../state/use-atom-command";
import { avalonClient, refreshAvalonAgents } from "./avalonClient";

/** Read at render: the day it names only changes at midnight, and a re-render reads it again. */
export const avalonRetiredWhenNow = (at: string | undefined) => avalonRetiredWhen(at, Date.now());

export interface AvalonAgentTarget {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly name: string;
}

/**
 * Retire and restore, each after one plain confirmation. A refusal is said in the owner's terms,
 * and the same row is the retry. `busy` names the agent being changed.
 */
export function useAvalonAgentRetire(environmentId: EnvironmentId) {
  const runRetire = useAtomCommand(avalonClient.leadRetire, { reportFailure: false });
  const runRestore = useAtomCommand(avalonClient.leadRestore, { reportFailure: false });
  const [busy, setBusy] = useState<AvalonAgentId | null>(null);

  const change = async (
    agent: AvalonAgentTarget,
    retiring: boolean,
    onDone?: () => void,
    nextTeamAgentId?: AvalonAgentId,
  ) => {
    if (busy !== null) return;
    setBusy(agent.agentId);
    const input = { orgId: agent.orgId, agentId: agent.agentId };
    const result = await (retiring
      ? runRetire({
          environmentId,
          input: nextTeamAgentId === undefined ? input : { ...input, nextTeamAgentId },
        })
      : runRestore({ environmentId, input }));
    setBusy(null);
    // Read again either way: a refusal usually means the list this screen holds is behind.
    refreshAvalonAgents(environmentId, agent.orgId);
    if (AsyncResult.isSuccess(result)) return onDone?.();
    const cause = AsyncResult.isFailure(result) ? squashAtomCommandFailure(result) : null;
    Dialog.alert(
      retiring ? `${agent.name} wasn't retired` : `${agent.name} wasn't restored`,
      retiring ? avalonRetireProblem(cause, agent.name) : avalonRestoreProblem(cause, agent.name),
    );
  };

  return {
    busy,
    /** `next`: the team agent's successor, picked before this confirmation. */
    retire: (
      agent: AvalonAgentTarget,
      onDone?: () => void,
      next?: { readonly agentId: AvalonAgentId; readonly name: string },
    ) => {
      const copy = avalonRetireCopy(agent.name);
      Dialog.confirm({
        title: copy.title,
        message:
          next === undefined
            ? copy.detail
            : `${copy.detail} The team will talk to ${next.name} instead.`,
        confirmText: copy.confirm,
        destructive: true,
        onConfirm: () => void change(agent, true, onDone, next?.agentId),
      });
    },
    restore: (agent: AvalonAgentTarget, onDone?: () => void) => {
      void change(agent, false, onDone);
    },
  };
}
