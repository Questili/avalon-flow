import { useAtomValue } from "@effect/atom-react";
import type { KinChatId, KinWorkStep } from "@t3tools/contracts";
import { useRef, useState } from "react";

import { kinListSend } from "../kinLists.ts";
import { runKinCommand } from "../kinRunCommand.ts";
import { KIN_SPACE_COPY } from "../kinSpace.ts";
import { kinRecordDiscussChat, type KinSpaceRecordCollabTarget } from "../kinSpaceRecordActions.ts";
import { kinWorkStepProblem } from "../kinWork.ts";
import type { KinHookApp } from "./kinHookApp.ts";

/**
 * A custom record's own discussion and checklist. Discuss opens (or makes) the record's chat;
 * steps tick and grow through the same Work commands a task's do. Mount per record scope.
 */
export function useKinSpaceRecordCollab<R, E>(
  app: KinHookApp<R, E>,
  record: KinSpaceRecordCollabTarget,
  m: (copy: string) => string,
  openChat: (chatId: KinChatId) => void,
) {
  const { kinClient, registry } = app;
  const { environmentId, orgId, key } = record;
  const canDiscuss = useAtomValue(kinClient.workDiscuss.permissionAtom(environmentId));
  const canUpdate = useAtomValue(kinClient.workUpdate.permissionAtom(environmentId));
  const [busy, setBusy] = useState<"discuss" | "steps" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const sending = useRef(false);
  const online = () => app.kinHostConnected(environmentId);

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
      const result = await kinListSend({
        online,
        send: () =>
          runKinCommand(registry, kinClient.workDiscuss, {
            environmentId,
            input: { orgId, key, registerId: record.registerId },
          }),
      });
      if (!result.ok) return setProblem(result.problem);
      const chatId = kinRecordDiscussChat(result.value);
      if (chatId === null) return setProblem(m(KIN_SPACE_COPY.discussFailed));
      openChat(chatId);
    });

  const steps: ReadonlyArray<KinWorkStep> = record.checklist ?? [];
  const sendSteps = (next: ReadonlyArray<KinWorkStep>) =>
    run("steps", async () => {
      const result = await kinListSend({
        online,
        send: () =>
          runKinCommand(registry, kinClient.workUpdate, {
            environmentId,
            input: { orgId, key, rev: record.rev, steps: next },
          }),
      });
      if (!result.ok) setProblem(result.changed ? m(KIN_SPACE_COPY.stepFailed) : result.problem);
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
        const result = await kinListSend({
          online,
          send: () =>
            runKinCommand(registry, kinClient.workTickStep, {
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
      const refused = kinWorkStepProblem(typed, steps.length);
      if (refused !== null) return refused;
      if (await sendSteps([...steps, { title: typed, done: false }])) return null;
    },
    removeStep: (index: number) =>
      canUpdate ? sendSteps(steps.filter((_, at) => at !== index)) : Promise.resolve(),
    canChangeSteps: canUpdate && record.canEdit,
  };
}
