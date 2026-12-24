import { useAtomValue } from "@effect/atom-react";
import { makeAvalonEngineBuildHooks } from "@t3tools/client-runtime/avalon/engine/buildClient";
import { avalonSetUpChief } from "@t3tools/client-runtime/avalon/avalonSetUp";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";

import { avalonHaptics } from "../avalonHaptics";
import { avalonClient } from "../state/avalonClient";
import { avalonHookApp } from "../state/avalonHookApp";
import { useAvalonOpenAgentChat } from "../state/useAvalonOpenChat";
import type { AvalonWorkTarget } from "../state/useAvalonWork";

export const {
  useAvalonEngineDraftStudio,
  useAvalonEngineDraftTryPage,
  useAvalonEngineDraftWatch,
  useAvalonEnginePublish,
  useAvalonEngineStarterPage,
  useAvalonEngineStarters,
  useAvalonEngineStarterUse,
} = makeAvalonEngineBuildHooks(avalonHookApp);

export interface EngineAskChief {
  readonly busy: boolean;
  /** Why the chat didn't open. */
  readonly problem: string | null;
  /** Opens their chat with these words in its box. Nothing is sent until the person sends it. */
  readonly ask: (words: string) => void;
}

/** The person's own chat with their Chief of staff, who builds and changes Spaces; null without one. */
export function useEngineAskChief(target: AvalonWorkTarget): EngineAskChief | null {
  const { environmentId, orgId } = target;
  const read = useAtomValue(avalonClient.leads({ environmentId, input: { orgId } }));
  const openAgentChat = useAvalonOpenAgentChat();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const chief = avalonSetUpChief(Option.getOrNull(AsyncResult.value(read))?.leads ?? []);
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
        if (why !== null) avalonHaptics.error();
      });
    },
  };
}
