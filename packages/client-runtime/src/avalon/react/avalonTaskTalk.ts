import { useAtomValue } from "@effect/atom-react";
import type { AvalonAgentId, AvalonChatId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { msg, type M } from "gt-i18n";
import { useState } from "react";
import { avalonFailure } from "../avalonAnswers.ts";
import { avalonAskAgents } from "../avalonAskRecord.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import type { AvalonWorkDraft } from "../avalonWork.ts";
import { makeAvalonAgentRequest } from "./avalonAgentRequest.ts";
import type { AvalonHookApp } from "./avalonHookApp.ts";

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

export function makeAvalonTaskTalk<R, ER>(app: AvalonHookApp<R, ER>) {
  const useRequest = makeAvalonAgentRequest(app);
  return function useTaskTalk(target: AvalonScreenTarget, draft: AvalonWorkDraft, m: M) {
    const request = useRequest(target);
    const result = useAtomValue(
      app.avalonClient.leads({
        environmentId: target.environmentId,
        input: { orgId: target.orgId },
      }),
    );
    const agents = avalonAskAgents(Option.getOrNull(AsyncResult.value(result)));
    const [picked, pick] = useState<AvalonAgentId | null>(null);
    const [sent, setSent] = useState<AvalonChatId | null>(null);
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
          ? avalonFailure(result.cause, m(TALK.failed), {}, m).text
          : m(TALK.none),
      send: async () => {
        if (disabled || !selected) return;
        setSent(await request.send(selected.agentId, body));
      },
    };
  };
}
