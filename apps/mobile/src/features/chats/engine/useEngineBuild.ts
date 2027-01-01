import { createAvalonRpcCommand } from "@t3tools/client-runtime/avalon/avalonAccess";
import { runAvalonCommand } from "@t3tools/client-runtime/avalon/avalonRunCommand";
import { avalonPicked, avalonPickRead } from "@t3tools/client-runtime/avalon/engine/picks";
import { avalonListSend } from "@t3tools/client-runtime/avalon/avalonLists";
import type { AvalonEngineDraftStudio } from "@t3tools/contracts/avalonEngineBuild";
import type { AvalonLeadsListResult } from "@t3tools/contracts/avalonLead";
import type { EngineChoices } from "./EngineFormFields";
import type { EngineSend } from "./useEngineActs";
import { useAtomValue } from "@effect/atom-react";
import { makeAvalonEngineBuildHooks } from "@t3tools/client-runtime/avalon/engine/buildClient";
import { avalonSetUpChief } from "@t3tools/client-runtime/avalon/avalonSetUp";
import { makeAvalonSpaceAskHooks } from "@t3tools/client-runtime/avalon/react/avalonSpaceAskHooks";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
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
  useAvalonEngineDraftTryAct,
  useAvalonEngineDraftTryReset,
  useAvalonEngineDraftTryPage,
  useAvalonEngineDraftWatch,
  useAvalonEnginePublish,
  useAvalonEngineStarterPage,
  useAvalonEngineStarters,
  useAvalonEngineStarterAdd,
} = makeAvalonEngineBuildHooks(avalonHookApp);

export const { useAvalonSpaceAsk, useAvalonSpaceAskSends, useAvalonSpaceAskWaits } =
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

/** Only the draft host supplies this capability. Starter previews remain read-only. */
export function enginePracticeEnabled(send: EngineSend) {
  return "practice" in send && send.practice === true;
}

const tryList = createAvalonRpcCommand(avalonHookApp.runtime, {
  label: "avalon:engine:draft:choice",
  tag: "avalon.engine.build.tryList",
});

export function practiceChoices(
  target: AvalonWorkTarget,
  draftId: string,
  space: string,
  role: string | undefined,
  people: AvalonEngineDraftStudio["people"],
): EngineChoices {
  const { environmentId, orgId } = target;
  return async (field, text, near = []) => {
    if (field.type._tag === "person")
      return {
        options: people
          .filter((person) => person.name.toLocaleLowerCase().includes(text.toLocaleLowerCase()))
          .map(({ id, name }) => ({ id, text: name })),
      };
    if (field.type._tag !== "link") return null;
    const { kind } = field.type;
    const found = await avalonPickRead(
      (more) =>
        avalonListSend({
          online: () => avalonHookApp.avalonHostConnected(environmentId),
          send: () =>
            runAvalonCommand(avalonHookApp.registry, tryList, {
              environmentId,
              input: {
                orgId,
                draftId,
                space,
                ...(role === undefined ? {} : { role }),
                screen: "home",
                block: `pick.${kind}`,
                ...(text === "" ? {} : { search: text }),
                ...more,
              },
            }),
        }),
      near,
    );
    if (!found.ok) return null;
    const { options, none } = avalonPicked(found.value);
    return { options: options.map(({ name, ...one }) => ({ ...one, text: name })), none };
  };
}
