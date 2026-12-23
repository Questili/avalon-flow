import { useAtomValue } from "@effect/atom-react";
import { makeKinEngineBuildHooks } from "@t3tools/client-runtime/kin/engine/buildClient";
import { kinSetUpChief } from "@t3tools/client-runtime/kin/kinSetUp";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";

import { kinHaptics } from "../kinHaptics";
import { kinClient } from "../state/kinClient";
import { kinHookApp } from "../state/kinHookApp";
import { useKinOpenAgentChat } from "../state/useKinOpenChat";
import type { KinWorkTarget } from "../state/useKinWork";

export const {
  useKinEngineDraftStudio,
  useKinEngineDraftTryPage,
  useKinEngineDraftWatch,
  useKinEnginePublish,
  useKinEngineStarterPage,
  useKinEngineStarters,
  useKinEngineStarterUse,
} = makeKinEngineBuildHooks(kinHookApp);

export interface EngineAskChief {
  readonly busy: boolean;
  /** Why the chat didn't open. */
  readonly problem: string | null;
  /** Opens their chat with these words in its box. Nothing is sent until the person sends it. */
  readonly ask: (words: string) => void;
}

/** The person's own chat with their Chief of staff, who builds and changes Spaces; null without one. */
export function useEngineAskChief(target: KinWorkTarget): EngineAskChief | null {
  const { environmentId, orgId } = target;
  const read = useAtomValue(kinClient.leads({ environmentId, input: { orgId } }));
  const openAgentChat = useKinOpenAgentChat();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const chief = kinSetUpChief(Option.getOrNull(AsyncResult.value(read))?.leads ?? []);
  if (chief === null) return null;
  return {
    busy,
    problem,
    ask: (words) => {
      setBusy(true);
      setProblem(null);
      void openAgentChat(environmentId, orgId, chief.agentId, words).then((why) => {
        setBusy(false);
        setProblem(why);
        if (why !== null) kinHaptics.error();
      });
    },
  };
}
