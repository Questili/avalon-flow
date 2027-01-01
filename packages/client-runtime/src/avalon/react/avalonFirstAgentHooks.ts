import { useAtomValue } from "@effect/atom-react";
import type { AvalonChatId } from "@t3tools/contracts/avalonChat";
import type { AvalonLeadsListResult } from "@t3tools/contracts/avalonLead";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useEffect, useRef, useState } from "react";

import { squashAtomCommandFailure } from "../../state/runtime.ts";
import type { AvalonClient } from "../avalonClient.ts";
import {
  AVALON_CHIEF_OF_STAFF,
  avalonLeadDraftCheck,
  avalonLeadFormModel,
  avalonLeadSaveProblem,
} from "../avalonLeadPresentation.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import type { AvalonHookApp } from "./avalonHookApp.ts";

/** The signed-in models a new agent may start on, as each app's model picker reads them. */
export interface AvalonOfferedModels {
  readonly offered: ReadonlyArray<ModelSelection>;
  readonly withMediumEffort: (selection: ModelSelection) => ModelSelection;
  readonly checking: boolean;
}

/** What Chats shows while a new company has no agent yet; null once it has, or for a teammate. */
export type AvalonFirstAgent =
  | { readonly _tag: "making" }
  | { readonly _tag: "account" }
  | { readonly _tag: "failed"; readonly problem: string; readonly retry: () => void };

const noLeadsAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonLeadsListResult, unknown>> = Atom.make(
  AsyncResult.initial<AvalonLeadsListResult, unknown>(),
);

/** Whether this company never had an agent, and this person may add its first. */
function useWantsFirstAgent(avalonClient: AvalonClient, target: AvalonScreenTarget | null) {
  const canAdd = useAtomValue(
    avalonClient.leadCreate.permissionAtom(target?.environmentId ?? null),
  );
  const leads = Option.getOrNull(
    AsyncResult.value(
      useAtomValue<AsyncResult.AsyncResult<AvalonLeadsListResult, unknown>>(
        target === null
          ? noLeadsAtom
          : avalonClient.leads({
              environmentId: target.environmentId,
              input: { orgId: target.orgId },
            }),
      ),
    ),
  );
  return canAdd && leads !== null && leads.leads.length === 0;
}

/** Whether the first agent waits for an AI account, for the screens that don't make it themselves. */
export const makeAvalonNeedsAiHook = (avalonClient: AvalonClient) =>
  function useAvalonNeedsAi(
    target: AvalonScreenTarget | null,
    models: Pick<AvalonOfferedModels, "offered" | "checking">,
  ): boolean {
    const wanted = useWantsFirstAgent(avalonClient, target);
    return wanted && !models.checking && models.offered.length === 0;
  };

/**
 * A new company's Chief of staff is made with its defaults the first time someone who may add
 * agents opens Chats and an AI account can run it, then `onMade` opens its chat.
 */
export function makeAvalonFirstAgentHook<R, ER>(
  app: Pick<AvalonHookApp<R, ER>, "useAtomCommand"> & {
    readonly avalonClient: AvalonClient;
    readonly refreshAvalonAgents: (
      environmentId: AvalonScreenTarget["environmentId"],
      orgId: AvalonScreenTarget["orgId"],
    ) => void;
  },
) {
  const { avalonClient, refreshAvalonAgents, useAtomCommand } = app;
  return function useAvalonFirstAgent(
    { environmentId, orgId }: AvalonScreenTarget,
    models: AvalonOfferedModels,
    onMade: (chatId: AvalonChatId) => void,
  ): AvalonFirstAgent | null {
    const wanted = useWantsFirstAgent(avalonClient, { environmentId, orgId });
    const create = useAtomCommand(avalonClient.leadCreate, { reportFailure: false });
    const [problem, setProblem] = useState<string | null>(null);
    const making = useRef(false);
    const shown = useRef(false);
    const model = avalonLeadFormModel(models.offered, null, models.withMediumEffort);
    const start = wanted && model !== null && problem === null;

    const make = async () => {
      const draft = avalonLeadDraftCheck(AVALON_CHIEF_OF_STAFF);
      if (making.current || model === null || !draft.ok) return;
      making.current = true;
      const { name, domain, charter } = draft;
      const result = await create({
        environmentId,
        input: { orgId, name, domain, charter, model },
      });
      making.current = false;
      if (result._tag !== "Success") {
        setProblem(avalonLeadSaveProblem(squashAtomCommandFailure(result), true));
        return;
      }
      refreshAvalonAgents(environmentId, orgId);
      if (shown.current) onMade(result.value.ownerChatId);
    };

    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a new company's first agent is made on the host once an AI account can run it
    useEffect(() => {
      shown.current = true;
      if (start) void make();
      return () => {
        shown.current = false;
      };
    }, [start]);

    if (!wanted) return null;
    if (problem !== null) return { _tag: "failed", problem, retry: () => setProblem(null) };
    return { _tag: model === null && !models.checking ? "account" : "making" };
  };
}
