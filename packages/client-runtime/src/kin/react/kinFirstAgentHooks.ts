import { useAtomValue } from "@effect/atom-react";
import type { KinChatId, ModelSelection } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useEffect, useRef, useState } from "react";

import { squashAtomCommandFailure } from "../../state/runtime.ts";
import type { KinClient } from "../kinClient.ts";
import {
  KIN_CHIEF_OF_STAFF,
  kinLeadDraftCheck,
  kinLeadFormModel,
  kinLeadSaveProblem,
} from "../kinLeadPresentation.ts";
import type { KinScreenTarget } from "../kinScreenReads.ts";
import type { KinHookApp } from "./kinHookApp.ts";

/** The signed-in models a new agent may start on, as each app's model picker reads them. */
export interface KinOfferedModels {
  readonly offered: ReadonlyArray<ModelSelection>;
  readonly withMediumEffort: (selection: ModelSelection) => ModelSelection;
  readonly checking: boolean;
}

/** What Chats shows while a new company has no agent yet; null once it has, or for a teammate. */
export type KinFirstAgent =
  | { readonly _tag: "making" }
  | { readonly _tag: "account" }
  | { readonly _tag: "failed"; readonly problem: string; readonly retry: () => void };

/**
 * A new company's Chief of staff is made with its defaults the first time someone who may add
 * agents opens Chats and an AI account can run it, then `onMade` opens its chat.
 */
export function makeKinFirstAgentHook<R, ER>(
  app: Pick<KinHookApp<R, ER>, "useAtomCommand"> & {
    readonly kinClient: KinClient;
    readonly refreshKinAgents: (
      environmentId: KinScreenTarget["environmentId"],
      orgId: KinScreenTarget["orgId"],
    ) => void;
  },
) {
  const { kinClient, refreshKinAgents, useAtomCommand } = app;
  return function useKinFirstAgent(
    { environmentId, orgId }: KinScreenTarget,
    models: KinOfferedModels,
    onMade: (chatId: KinChatId) => void,
  ): KinFirstAgent | null {
    const canAdd = useAtomValue(kinClient.leadCreate.permissionAtom(environmentId));
    const leads = Option.getOrNull(
      AsyncResult.value(useAtomValue(kinClient.leads({ environmentId, input: { orgId } }))),
    );
    const create = useAtomCommand(kinClient.leadCreate, { reportFailure: false });
    const [problem, setProblem] = useState<string | null>(null);
    const making = useRef(false);
    const shown = useRef(false);
    const wanted = canAdd && leads !== null && leads.leads.length === 0;
    const model = kinLeadFormModel(models.offered, null, models.withMediumEffort);
    const start = wanted && model !== null && problem === null;

    const make = async () => {
      const draft = kinLeadDraftCheck(KIN_CHIEF_OF_STAFF);
      if (making.current || model === null || !draft.ok) return;
      making.current = true;
      const { name, domain, charter } = draft;
      const result = await create({
        environmentId,
        input: { orgId, name, domain, charter, model },
      });
      making.current = false;
      if (result._tag !== "Success") {
        setProblem(kinLeadSaveProblem(squashAtomCommandFailure(result), true));
        return;
      }
      refreshKinAgents(environmentId, orgId);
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
