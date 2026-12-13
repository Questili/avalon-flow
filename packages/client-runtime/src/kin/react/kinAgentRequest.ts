import { useAtomValue } from "@effect/atom-react";
import type { KinAgentId, KinChatId } from "@t3tools/contracts";
import { useRef, useState } from "react";

import { environmentSessionGenerationAtom } from "../../state/runtime.ts";
import { kinListSend } from "../kinLists.ts";
import type { KinScreenTarget } from "../kinScreenReads.ts";
import type { KinHookApp } from "./kinHookApp.ts";

/** Send only the reviewed request. Never read, replace or submit the direct chat's composer. */
export function makeKinAgentRequest<R, ER>(app: KinHookApp<R, ER>) {
  const { kinClient, useAtomCommand } = app;
  return function useKinAgentRequest({ environmentId, orgId }: KinScreenTarget) {
    const canChat = useAtomValue(kinClient.chatWithAgent.permissionAtom(environmentId));
    const canSend = useAtomValue(kinClient.send.permissionAtom(environmentId));
    const allowed = canChat && canSend;
    const open = useAtomCommand(kinClient.chatWithAgent, { reportFailure: false });
    const post = useAtomCommand(kinClient.send, { reportFailure: false });
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const sending = useRef(false);
    const retry = useRef<{ chatId: KinChatId; body: string; clientMessageId: string } | null>(null);

    const send = async (agentId: KinAgentId, body: string): Promise<KinChatId | null> => {
      if (!allowed || sending.current || !body.trim()) return null;
      sending.current = true;
      setBusy(true);
      setProblem(null);
      try {
        const session = environmentSessionGenerationAtom(app.runtime, environmentId);
        const generation = app.registry.get(session);
        const online = () =>
          app.kinHostConnected(environmentId) && app.registry.get(session) === generation;
        const chat = await kinListSend({
          online,
          send: () => open({ environmentId, input: { orgId, agentId } }),
        });
        if (!chat.ok) {
          setProblem(chat.problem);
          return null;
        }
        const { chatId } = chat.value;
        // A retry after losing the server's reply must not post the same request twice.
        const input =
          retry.current?.chatId === chatId && retry.current.body === body
            ? retry.current
            : { chatId, body, clientMessageId: app.newId() };
        retry.current = input;
        const sent = await kinListSend({ online, send: () => post({ environmentId, input }) });
        if (!sent.ok) {
          setProblem(sent.problem);
          return null;
        }
        retry.current = null;
        return chatId;
      } finally {
        sending.current = false;
        setBusy(false);
      }
    };
    return { allowed, busy, problem, send };
  };
}
