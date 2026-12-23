import { useAtomValue } from "@effect/atom-react";
import type { AvalonChatId, AvalonWorkStep } from "@t3tools/contracts";
import { useRef, useState } from "react";

import { avalonListSend } from "../avalonLists.ts";
import { runAvalonCommand } from "../avalonRunCommand.ts";
import { AVALON_SPACE_COPY } from "../avalonSpace.ts";
import {
  avalonRecordDiscussChat,
  type AvalonSpaceRecordCollabTarget,
} from "../avalonSpaceRecordActions.ts";
import { avalonWorkStepProblem } from "../avalonWork.ts";
import type { AvalonHookApp } from "./avalonHookApp.ts";

/**
 * A custom record's own discussion and checklist. Discuss opens (or makes) the record's chat;
 * steps tick and grow through the same Work commands a task's do. Mount per record scope.
 */
export function useAvalonSpaceRecordCollab<R, E>(
  app: AvalonHookApp<R, E>,
  record: AvalonSpaceRecordCollabTarget,
  m: (copy: string) => string,
  openChat: (chatId: AvalonChatId) => void,
) {
  const { avalonClient, registry } = app;
  const { environmentId, orgId, key } = record;
  const canDiscuss = useAtomValue(avalonClient.workDiscuss.permissionAtom(environmentId));
  const canUpdate = useAtomValue(avalonClient.workUpdate.permissionAtom(environmentId));
  const [busy, setBusy] = useState<"discuss" | "steps" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const sending = useRef(false);
  const online = () => app.avalonHostConnected(environmentId);

  async function run<A>(kind: "discuss" | "steps", work: () => Promise<A>) {
    if (sending.current) return;
    sending.current = true;
    setBusy(kind);
    setProblem(null);
    try {
      return await work();
    } finally {
      sending.current = false;
      setBusy(null);
    }
  }

  const discuss = () =>
    run("discuss", async () => {
      const result = await avalonListSend({
        online,
        send: () =>
          runAvalonCommand(registry, avalonClient.workDiscuss, {
            environmentId,
            input: { orgId, key, registerId: record.registerId },
          }),
      });
      if (!result.ok) return setProblem(result.problem);
      const chatId = avalonRecordDiscussChat(result.value);
      if (chatId === null) return setProblem(m(AVALON_SPACE_COPY.discussFailed));
      openChat(chatId);
    });

  const steps: ReadonlyArray<AvalonWorkStep> = record.checklist ?? [];
  const sendSteps = (next: ReadonlyArray<AvalonWorkStep>) =>
    run("steps", async () => {
      const result = await avalonListSend({
        online,
        send: () =>
          runAvalonCommand(registry, avalonClient.workUpdate, {
            environmentId,
            input: { orgId, key, rev: record.rev, steps: next },
          }),
      });
      if (!result.ok) setProblem(result.changed ? m(AVALON_SPACE_COPY.stepFailed) : result.problem);
      return result.ok;
    });

  return {
    canDiscuss,
    busy,
    problem,
    discuss,
    tick: (index: number) =>
      run("steps", async () => {
        const step = steps[index];
        if (!step) return;
        const result = await avalonListSend({
          online,
          send: () =>
            runAvalonCommand(registry, avalonClient.workTickStep, {
              environmentId,
              input: { orgId, key, index, title: step.title, done: !step.done },
            }),
        });
        if (!result.ok) setProblem(result.problem);
      }),
    /** Null only for a saved step; failed sends report through problem. */
    addStep: async (title: string) => {
      const typed = title.trim();
      if (!typed || !canUpdate || !record.canEdit) return;
      const refused = avalonWorkStepProblem(typed, steps.length);
      if (refused !== null) return refused;
      if (await sendSteps([...steps, { title: typed, done: false }])) return null;
    },
    removeStep: (index: number) =>
      canUpdate ? sendSteps(steps.filter((_, at) => at !== index)) : Promise.resolve(),
    canChangeSteps: canUpdate && record.canEdit,
  };
}
