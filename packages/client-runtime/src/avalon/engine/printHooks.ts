import { useAtomValue } from "@effect/atom-react";
import type { AvalonChatId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonEnginePrintNext,
  AvalonEnginePrintOption,
} from "@t3tools/contracts/avalonEnginePrints";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Option from "effect/Option";

import { avalonListSend } from "../avalonLists.ts";
import { runAvalonCommand } from "../avalonRunCommand.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import type { AvalonHookApp, AvalonUseOpenChat } from "../react/avalonHookApp.ts";
import { useAvalonPendingGuard } from "../react/avalonPendingGuard.ts";
import { makeAvalonEnginePrintClient } from "./prints.ts";

const nothing: Atom.Atom<AsyncResult.AsyncResult<AvalonEnginePrintNext, unknown>> = Atom.make(
  AsyncResult.initial<AvalonEnginePrintNext, unknown>(),
);

/** Sending a record's page on one app's client. Call once per app. */
export function makeAvalonEnginePrintHooks<R, ER>(
  app: AvalonHookApp<R, ER>,
  uses: {
    readonly useAvalonOpenChat: AvalonUseOpenChat;
    /** Opens Home, where whatever waits on this person is answered. */
    readonly useAvalonOpenHome: () => (environmentId: EnvironmentId, orgId: AvalonOrgId) => void;
  },
) {
  const client = makeAvalonEnginePrintClient(app.runtime);

  /** Opens a mail's card where this person can read it: its chat, or Home when that isn't theirs. */
  function useAvalonOpenMail({ environmentId, orgId }: AvalonScreenTarget) {
    const openChat = uses.useAvalonOpenChat();
    const openHome = uses.useAvalonOpenHome();
    return (card: { readonly chatId: AvalonChatId; readonly onHome?: true | undefined }) =>
      card.onHome === true
        ? openHome(environmentId, orgId)
        : openChat(environmentId, orgId, card.chatId);
  }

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
    const openMail = useAvalonOpenMail({ environmentId, orgId });
    const { busy, run } = useAvalonPendingGuard();
    const read = useAtomValue(
      record === undefined || option === null
        ? nothing
        : client.enginePrintNext({ environmentId, input: { orgId, space, record, seq } }),
    );
    const next = Option.getOrNull(AsyncResult.value(read));
    if (record === undefined || option === null || next === null) return null;
    const { to, chatId, onHome } = next;
    if (to === undefined && chatId === undefined) return null;
    return {
      to,
      busy,
      send: async (): Promise<string | null> => {
        if (chatId !== undefined) {
          openMail({ chatId, onHome });
          return null;
        }
        // A second tap while the first is on its way is that same tap.
        const answer = await run(() =>
          avalonListSend({
            online: () => app.avalonHostConnected(environmentId),
            send: () =>
              runAvalonCommand(app.registry, client.enginePrintMail, {
                environmentId,
                input: { orgId, space, record, variant: option.id },
              }),
          }),
        );
        if (answer === undefined) return null;
        if (!answer.ok) return answer.problem;
        openMail(answer.value);
        return null;
      },
    };
  }

  return { useAvalonOpenMail, useAvalonSendPage };
}
