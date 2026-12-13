import { useAtomValue } from "@effect/atom-react";
import type { KinAgentId, KinChatId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { msg, type M } from "gt-i18n";
import { useState } from "react";
import { kinFailure } from "../kinAnswers.ts";
import { kinAskAgents } from "../kinAskRecord.ts";
import type { KinScreenTarget } from "../kinScreenReads.ts";
import type { KinWorkDraft } from "../kinWork.ts";
import { makeKinAgentRequest } from "./kinAgentRequest.ts";
import type { KinHookApp } from "./kinHookApp.ts";

export const TALK = {
  start: msg("Talk it through"),
  back: msg("Back to task"),
  who: msg("Choose an agent"),
  none: msg("No agent is available. You can still add the task yourself."),
  denied: msg("You can’t send messages from this device."),
  loading: msg("Loading agents…"),
  failed: msg("Couldn’t load agents."),
  send: msg("Send message"),
  open: msg("Open conversation"),
  question: msg("Help me plan this task. Don’t create it yet."),
  message: msg("What needs doing?"),
};

export function makeKinTaskTalk<R, ER>(app: KinHookApp<R, ER>) {
  const useRequest = makeKinAgentRequest(app);
  return function useTaskTalk(target: KinScreenTarget, draft: KinWorkDraft, m: M) {
    const request = useRequest(target);
    const result = useAtomValue(
      app.kinClient.leads({ environmentId: target.environmentId, input: { orgId: target.orgId } }),
    );
    const agents = kinAskAgents(Option.getOrNull(AsyncResult.value(result)));
    const [picked, pick] = useState<KinAgentId | null>(null);
    const [sent, setSent] = useState<KinChatId | null>(null);
    const selected =
      agents.find((agent) => agent.agentId === picked) ??
      (picked === null && agents.length === 1 ? agents[0] : undefined);
    const context = [
      m(TALK.question),
      ...[draft.party, draft.project, draft.deal].flatMap((ref) =>
        ref ? [ref.title + " (" + ref.key + ")"] : [],
      ),
    ].join("\n");
    const body = [context, draft.title.trim(), draft.notes.trim()].filter(Boolean).join("\n\n");
    const disabled =
      !request.allowed || request.busy || sent !== null || !selected || !draft.title.trim();
    return {
      agents,
      context,
      pick,
      selected,
      sent,
      disabled,
      busy: request.busy,
      problem: request.allowed ? request.problem : m(TALK.denied),
      empty: AsyncResult.isInitial(result)
        ? m(TALK.loading)
        : AsyncResult.isFailure(result)
          ? kinFailure(result.cause, m(TALK.failed), {}, m).text
          : m(TALK.none),
      send: async () => {
        if (disabled || !selected) return;
        setSent(await request.send(selected.agentId, body));
      },
    };
  };
}
