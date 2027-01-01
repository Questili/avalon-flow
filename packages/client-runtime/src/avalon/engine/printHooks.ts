import { useAtomValue } from "@effect/atom-react";
import type { AvalonChatId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonEnginePrintNext,
  AvalonEnginePrintOption,
  AvalonEnginePrintResult,
} from "@t3tools/contracts/avalonEnginePrints";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Option from "effect/Option";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { AVALON_OFFLINE_NOT_SENT } from "../avalonAnswers.ts";
import { avalonListSend, type AvalonListOutcome } from "../avalonLists.ts";
import { avalonNowMs } from "../avalonNow.ts";
import { runAvalonCommand } from "../avalonRunCommand.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import type { AvalonHookApp, AvalonUseOpenChat } from "../react/avalonHookApp.ts";
import { useAvalonPendingGuard } from "../react/avalonPendingGuard.ts";
import { makeAvalonEnginePrintClient } from "./prints.ts";

const nothing: Atom.Atom<AsyncResult.AsyncResult<AvalonEnginePrintNext, unknown>> = Atom.make(
  AsyncResult.initial<AvalonEnginePrintNext, unknown>(),
);

/** Which page of which record. */
export interface AvalonPrintPage {
  readonly space: string;
  readonly record: string;
  readonly variant: string;
}

/** A page as it was last printed, with what an app made of it to show and save. */
interface Printed<F> {
  readonly result: AvalonEnginePrintResult;
  readonly file: F;
  /** When the host last said so. */
  readonly at: number;
}

/**
 * A record's page while it is open: printed again when the record's own page is read again or the
 * connection returns, so it is never an old one without a word. Mount it once per page.
 */
export function useAvalonPrinted<F extends object>(
  now: {
    readonly print: () => Promise<AvalonListOutcome<AvalonEnginePrintResult>>;
    readonly online: boolean;
    /** When the host last answered for the record this is a page of. */
    readonly readAt: number | null;
  },
  files: {
    /** What this app shows and saves, or why it can't. */
    readonly make: (result: AvalonEnginePrintResult) => F | string | Promise<F | string>;
    readonly drop?: (file: F) => void;
  },
) {
  const { online, readAt } = now;
  const [tries, setTries] = useState(0);
  const asked = JSON.stringify([online, readAt, tries]);
  const [said, setSaid] = useState<{
    readonly asked: string;
    readonly page: Printed<F> | null;
    /** Empty when it can't say why. */
    readonly problem: string | null;
  }>({ asked: "", page: null, problem: null });
  const held = useRef<Printed<F> | null>(null);
  const printing = useRef<Promise<void>>(Promise.resolve());
  const print = useEffectEvent(now.print);
  const make = useEffectEvent(files.make);
  const drop = useEffectEvent((file: F) => files.drop?.(file));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- each print is filed on the host, so it is asked for when the record moves and never by a render
  useEffect(() => {
    let isWanted = true;
    const before = printing.current;
    const run = async () => {
      // One at a time: a burst of changes files one page once it is over, not one each.
      await before;
      if (!isWanted) return;
      const answer = await print();
      if (!isWanted) return;
      const old = held.current;
      if (!answer.ok) {
        // Kept for a connection that comes and goes; a page they may no longer have is let go.
        if (answer.retry !== true) held.current = null;
        setSaid({ asked, page: held.current, problem: answer.problem });
        if (old !== null && held.current === null) drop(old.file);
        return;
      }
      const { value: result } = answer;
      const isSame = old?.result.sha256 === result.sha256 && old.result.name === result.name;
      const file = isSame ? old.file : await make(result);
      if (typeof file === "string") {
        if (isWanted) setSaid({ asked, page: old, problem: file });
        return;
      }
      if (!isWanted) {
        if (!isSame) drop(file);
        return;
      }
      held.current = { result, file, at: avalonNowMs() };
      setSaid({ asked, page: held.current, problem: null });
      if (old !== null && !isSame) drop(old.file);
    };
    // Whatever was on its way when the connection went is not waited for once it is back.
    printing.current = online ? run() : Promise.resolve();
    return () => {
      isWanted = false;
    };
  }, [asked, online]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lets go of the last file once its page is closed
  useEffect(
    () => () => {
      if (held.current !== null) drop(held.current.file);
      held.current = null;
    },
    [],
  );

  const { page } = said;
  const isAnswered = online && said.asked === asked;
  return {
    /** Null until the first is made. While offline it is the last one, as of its `at`. */
    page,
    /** Shown in place of the page. Offline there is one only while no page is held. */
    problem: isAnswered ? said.problem : online || page !== null ? null : AVALON_OFFLINE_NOT_SENT,
    /** Only then is the page what the record says now, to be saved or shared. */
    isCurrent: isAnswered && said.problem === null,
    again: () => setTries((count) => count + 1),
  };
}

/** Printing and sending a record's page on one app's client. Call once per app. */
export function makeAvalonEnginePrintHooks<R, ER>(
  app: AvalonHookApp<R, ER>,
  uses: {
    readonly useAvalonOpenChat: AvalonUseOpenChat;
    /** Opens Home, where whatever waits on this person is answered. */
    readonly useAvalonOpenHome: () => (environmentId: EnvironmentId, orgId: AvalonOrgId) => void;
  },
) {
  const client = makeAvalonEnginePrintClient(app.runtime);

  /** Prints a page, which files it on its record too. */
  const printPage = ({ environmentId, orgId }: AvalonScreenTarget, page: AvalonPrintPage) =>
    avalonListSend({
      online: () => app.avalonHostConnected(environmentId),
      send: () =>
        runAvalonCommand(app.registry, client.enginePrint, {
          environmentId,
          input: { orgId, ...page },
        }),
    });
  /** Puts a page on a mail card. Only which page: the host says whom it goes to, as of now. */
  const mailPage = ({ environmentId, orgId }: AvalonScreenTarget, page: AvalonPrintPage) =>
    avalonListSend({
      online: () => app.avalonHostConnected(environmentId),
      send: () =>
        runAvalonCommand(app.registry, client.enginePrintMail, {
          environmentId,
          input: { orgId, ...page },
        }),
    });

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
          mailPage({ environmentId, orgId }, { space, record, variant: option.id }),
        );
        if (answer === undefined) return null;
        if (!answer.ok) return answer.problem;
        openMail(answer.value);
        return null;
      },
    };
  }

  return { useAvalonOpenMail, useAvalonSendPage, printPage, mailPage };
}
