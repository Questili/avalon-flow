import { useAtomValue } from "@effect/atom-react";
import type { AvalonEnginePrintNext, AvalonEnginePrintOption } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import * as Option from "effect/Option";
import { useState } from "react";

import { avalonListSend } from "../avalonLists.ts";
import { runAvalonCommand } from "../avalonRunCommand.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import type { AvalonHookApp, AvalonUseOpenChat } from "../react/avalonHookApp.ts";
import { makeAvalonEnginePrintClient } from "./prints.ts";

const nothing: Atom.Atom<AsyncResult.AsyncResult<AvalonEnginePrintNext, unknown>> = Atom.make(
  AsyncResult.initial<AvalonEnginePrintNext, unknown>(),
);

/** Sending a record's page on one app's client. Call once per app. */
export function makeAvalonEnginePrintHooks<R, ER>(
  app: AvalonHookApp<R, ER>,
  uses: { readonly useAvalonOpenChat: AvalonUseOpenChat },
) {
  const client = makeAvalonEnginePrintClient(app.runtime);

  /**
   * The step after a record is given out: its page, on a mail to whoever it is for. Null when that
   * isn't next, or can't be done from here. `send` puts the mail on a card and opens it; nothing goes
   * until that is tapped. It answers with why it couldn't.
   */
  function useAvalonSendPage(
    { environmentId, orgId }: AvalonScreenTarget,
    page: {
      readonly space: string;
      readonly record: string | undefined;
      /** The page a record past its first step is for; null while there is none. */
      readonly option: AvalonEnginePrintOption | null;
      /** Which answer the record's page is from. */
      readonly seq: number;
    },
  ) {
    const { space, record, option, seq } = page;
    const openChat = uses.useAvalonOpenChat();
    const [busy, setBusy] = useState(false);
    const read = useAtomValue(
      record === undefined || option === null
        ? nothing
        : client.enginePrintNext({ environmentId, input: { orgId, space, record, seq } }),
    );
    const next = Option.getOrNull(AsyncResult.value(read));
    if (record === undefined || option === null || next?.to === undefined) return null;
    const { to, chatId } = next;
    return {
      to,
      busy,
      send: async (): Promise<string | null> => {
        if (chatId !== undefined) {
          openChat(environmentId, orgId, chatId);
          return null;
        }
        setBusy(true);
        const answer = await avalonListSend({
          online: () => app.avalonHostConnected(environmentId),
          send: () =>
            runAvalonCommand(app.registry, client.enginePrintMail, {
              environmentId,
              input: { orgId, space, record, variant: option.id },
            }),
        });
        setBusy(false);
        if (!answer.ok) return answer.problem;
        openChat(environmentId, orgId, answer.value.chatId);
        return null;
      },
    };
  }

  return { useAvalonSendPage };
}
