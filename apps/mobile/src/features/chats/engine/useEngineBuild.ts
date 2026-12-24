import { useAtomValue } from "@effect/atom-react";
import { makeAvalonEngineBuildHooks } from "@t3tools/client-runtime/avalon/engine/buildClient";
import { avalonSetUpChief } from "@t3tools/client-runtime/avalon/avalonSetUp";
import { makeAvalonSpaceAskHooks } from "@t3tools/client-runtime/avalon/react/avalonSpaceAskHooks";
import type { AvalonLeadsListResult } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useState } from "react";

import { avalonHaptics } from "../avalonHaptics";
import { avalonOwnerLevelAtom } from "../state/avalonChatOnly";
import { avalonClient } from "../state/avalonClient";
import { avalonHookApp } from "../state/avalonHookApp";
import { appAtomRegistry } from "../../../state/atom-registry";
import { useAvalonOpenAgentChat, useAvalonTellAgent } from "../state/useAvalonOpenChat";
import type { AvalonWorkTarget } from "../state/useAvalonWork";

export const {
  useAvalonEngineDraftStudio,
  useAvalonEngineDraftTryPage,
  useAvalonEngineDraftWatch,
  useAvalonEnginePublish,
  useAvalonEngineStarterPage,
  useAvalonEngineStarters,
  useAvalonEngineStarterAdd,
} = makeAvalonEngineBuildHooks(avalonHookApp);

export const { useAvalonSpaceAsk, useAvalonSpaceAskSends } =
  makeAvalonSpaceAskHooks(appAtomRegistry);

export interface EngineAskChief {
  readonly busy: boolean;
  /** Why the chat didn't open. */
  readonly problem: string | null;
  /** Opens their chat with these words in its box. Nothing is sent until the person sends it. */
  readonly ask: (words: string) => void;
}

function useEngineChief({ environmentId, orgId }: AvalonWorkTarget) {
  const read = useAtomValue(avalonClient.leads({ environmentId, input: { orgId } }));
  return avalonSetUpChief(Option.getOrNull(AsyncResult.value(read))?.leads ?? []);
}

/** Sends the words to their Chief of staff and opens the chat, or says why not; null without one. */
export function useEngineTellChief(target: AvalonWorkTarget) {
  const chief = useEngineChief(target);
  const tellAgent = useAvalonTellAgent();
  if (chief === null) return null;
  return (words: string) => tellAgent(target.environmentId, target.orgId, chief.agentId, words);
}

const noLeadsAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonLeadsListResult, unknown>> = Atom.make(
  AsyncResult.initial<AvalonLeadsListResult, unknown>(),
);
const notOwnerAtom = Atom.make(false);

/** Whether New Space leads anywhere: an owner adds one, and others ask the Chief of staff for it. */
export function useEngineMayStart(target: AvalonWorkTarget | null) {
  const read = useAtomValue(
    target === null
      ? noLeadsAtom
      : avalonClient.leads({
          environmentId: target.environmentId,
          input: { orgId: target.orgId },
        }),
  );
  const owner = useAtomValue(
    target === null ? notOwnerAtom : avalonOwnerLevelAtom(target.environmentId),
  );
  return owner || avalonSetUpChief(Option.getOrNull(AsyncResult.value(read))?.leads ?? []) !== null;
}

/** The person's own chat with their Chief of staff, who builds and changes Spaces; null without one. */
export function useEngineAskChief(target: AvalonWorkTarget): EngineAskChief | null {
  const { environmentId, orgId } = target;
  const openAgentChat = useAvalonOpenAgentChat();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const chief = useEngineChief(target);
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
