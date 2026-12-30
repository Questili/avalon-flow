import { useAtomValue } from "@effect/atom-react";
import type { AvalonAgentId, AvalonChatId } from "@t3tools/contracts/avalonChat";
import { useRef, useState } from "react";

import { environmentSessionGenerationAtom } from "../../state/runtime.ts";
import { avalonListSend } from "../avalonLists.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import type { AvalonHookApp } from "./avalonHookApp.ts";

/** Send only the reviewed request. Never read, replace or submit the direct chat's composer. */
export function makeAvalonAgentRequest<R, ER>(app: AvalonHookApp<R, ER>) {
  const { avalonClient, useAtomCommand } = app;
  return function useAvalonAgentRequest({ environmentId, orgId }: AvalonScreenTarget) {
    const canChat = useAtomValue(avalonClient.chatWithAgent.permissionAtom(environmentId));
    const canSend = useAtomValue(avalonClient.send.permissionAtom(environmentId));
    const allowed = canChat && canSend;
    const open = useAtomCommand(avalonClient.chatWithAgent, { reportFailure: false });
    const post = useAtomCommand(avalonClient.send, { reportFailure: false });
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const sending = useRef(false);
    const retry = useRef<{ chatId: AvalonChatId; body: string; clientMessageId: string } | null>(
      null,
    );

    const send = async (agentId: AvalonAgentId, body: string): Promise<AvalonChatId | null> => {
      if (!allowed || sending.current || !body.trim()) return null;
      sending.current = true;
      setBusy(true);
      setProblem(null);
      try {
        const session = environmentSessionGenerationAtom(app.runtime, environmentId);
        const generation = app.registry.get(session);
        const online = () =>
          app.avalonHostConnected(environmentId) && app.registry.get(session) === generation;
        const chat = await avalonListSend({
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
        const sent = await avalonListSend({ online, send: () => post({ environmentId, input }) });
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
