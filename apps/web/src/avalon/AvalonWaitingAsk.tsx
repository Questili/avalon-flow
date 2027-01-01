import { useAtomValue } from "@effect/atom-react";
import type { AvalonCardBar as AvalonCardBarView } from "@t3tools/client-runtime/avalon/avalonCardBar";
import { rereadAvalonAsk } from "@t3tools/client-runtime/avalon/avalonAskRead";
import { avalonChoiceFailureNotice } from "@t3tools/client-runtime/avalon/avalonChoicePresentation";
import { createAvalonCardActions } from "@t3tools/client-runtime/avalon/avalonDeferralPresentation";
import {
  AVALON_ASK_SHARED_COPY,
  avalonAskSharedShown,
  avalonAskWidgetView,
  avalonChatDirect,
  avalonHomeAskBar,
} from "@t3tools/client-runtime/avalon/avalonAskBlocks";
import {
  avalonWaitingAskId,
  avalonWaitingAskInput,
  type AvalonWaitingAskTarget,
} from "@t3tools/client-runtime/avalon/avalonWaitingAsk";
import { avalonWorkReadState } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  AvalonAskId,
  AvalonChatSummary,
  AvalonPersonId,
  AvalonWaitingItem,
} from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import { useGT, useMessages } from "gt-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useRef, useState, type ReactNode } from "react";

import { Dialog, DialogPanel, DialogPopup } from "../components/ui/dialog";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useAvalonAskViewer } from "./AvalonAskBlocks";
import { AvalonAskedCard } from "./AvalonAskedCard";
import { AvalonCardBar } from "./AvalonCardBar";
import { AvalonReadProblem } from "./AvalonReadProblem";
import { AVALON_MAIN_ID } from "./AvalonSidebar";
import { avalonKeepFocus } from "./avalonFocus";
import { randomUUID } from "../lib/utils";
import { useAtomCommand } from "../state/use-atom-command";
import { avalonClient } from "./avalonClient";

/** An answered question leaves Home; the keyboard goes on to what is under it. */
const keepQuestionFocus = avalonKeepFocus(undefined, (part) => {
  const row = part.closest("li") ?? part;
  const under = [...(row.closest("main")?.querySelectorAll<HTMLElement>("a, button") ?? [])].find(
    (one) =>
      !row.contains(one) &&
      (row.compareDocumentPosition(one) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
  );
  return under ?? document.getElementById(AVALON_MAIN_ID);
});

interface AvalonWaitingAskProps {
  /** The row as the host last sent it; a new one is a fresh read. */
  readonly item: AvalonWaitingItem;
  /** Who answers: the viewer, not always the row's person (a co-owner's owner-level ask). */
  readonly viewerPersonId: AvalonPersonId | null;
  readonly environmentId: EnvironmentId;
  /** The inbox's chats, to tell whether the ask's chat is someone's own; empty until read. */
  readonly chats: ReadonlyArray<AvalonChatSummary>;
  /** The way to the whole card, for a question that isn't answered here. */
  readonly open: ReactNode;
  /** Reads Home again from the host. */
  readonly onReread: () => void;
}

/** An open question on Home, read by its id. */
export function AvalonWaitingAsk(props: AvalonWaitingAskProps) {
  const askId = avalonWaitingAskId(props.item);
  return askId === null ? null : <AvalonWaitingOneAsk {...props} askId={askId} />;
}

/**
 * An ask on Home, short: its status, and the answers of a card that is only its question
 * (`avalonHomeAskBar`). Any other is opened to be read and answered whole.
 */
function AvalonWaitingOneAsk(props: AvalonWaitingAskProps & { readonly askId: AvalonAskId }) {
  const { environmentId, item } = props;
  const m = useMessages();
  const gt = useGT();
  const direct = avalonChatDirect(props.chats.find((chat) => chat.chatId === item.chatId));
  const read = avalonClient.askCard({ environmentId, input: { askId: props.askId } });
  const result = useAtomValue(read);
  const card = Option.getOrNull(AsyncResult.value(result));
  const viewer = useAvalonAskViewer(environmentId, props.viewerPersonId);
  if (card === null && AsyncResult.isFailure(result))
    return (
      <AvalonReadProblem
        environmentId={environmentId}
        state={avalonWorkReadState(result)}
        words={{
          what: gt`Couldn't load this question.`,
          loading: gt`Loading this question…`,
          gone: gt`You can't open this question here. It may be settled already, or not shared with you.`,
        }}
        placeholder={<></>}
        className="px-2 pb-2"
        onRetry={() => appAtomRegistry.refresh(read)}
      />
    );
  if (card?.kind === "line") return null;
  const ask = card?.ask ?? null;
  const view = ask === null ? null : avalonAskWidgetView(ask.widget, viewer);
  const bar =
    ask === null || view === null
      ? null
      : avalonHomeAskBar(ask, view, props.viewerPersonId, item, m);
  const status = item.status ?? null;
  if (status === null && ask === null) return null;
  return (
    <div
      ref={keepQuestionFocus}
      tabIndex={-1}
      className="flex flex-col gap-1.5 px-2 pb-2 outline-none"
    >
      {status === null ? null : <p className="text-xs text-muted-foreground">{status}</p>}
      {ask === null ? null : bar === null ? (
        props.open
      ) : (
        <>
          {avalonAskSharedShown(direct, view?.mayTap === true) ? (
            <p className="text-xs text-muted-foreground">{m(AVALON_ASK_SHARED_COPY)}</p>
          ) : null}
          <AvalonWaitingAnswers
            {...props}
            target={ask.widget}
            bar={bar}
            onTapped={() => appAtomRegistry.refresh(read)}
          />
        </>
      )}
    </div>
  );
}

/**
 * One ask's whole card in a dialog, read by id: a Waiting-on-you or Needs-you row whose card is
 * in a chat the viewer isn't in.
 */
export function AvalonAskDialog(props: {
  readonly askId: AvalonAskId;
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
  readonly viewerPersonId: AvalonPersonId | null;
  /** The inbox's chats: the card's own chat says whether everyone in it sees the answer. */
  readonly chats: ReadonlyArray<AvalonChatSummary>;
  readonly label: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const read = avalonClient.askCard({
    environmentId: props.environmentId,
    input: { askId: props.askId },
  });
  const result = useAtomValue(read);
  const card = Option.getOrNull(AsyncResult.value(result));
  const gt = useGT();
  const unavailable = gt`You can't open this question here. It may be settled already, or not shared with you.`;
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogPopup aria-label={props.label}>
        <DialogPanel>
          <AvalonReadProblem
            environmentId={props.environmentId}
            state={card === null ? avalonWorkReadState(result) : { _tag: "ready" }}
            words={{
              what: gt`Couldn't load this question.`,
              loading: gt`Loading this question…`,
              gone: unavailable,
            }}
            onRetry={() => appAtomRegistry.refresh(read)}
          >
            {card?.kind === "card" ? (
              <AvalonAskedCard
                ask={card.ask}
                environmentId={props.environmentId}
                orgId={props.orgId}
                viewerPersonId={props.viewerPersonId}
                direct={avalonChatDirect(
                  props.chats.find((chat) => chat.chatId === card.ask.chatId),
                )}
                onTapped={() => rereadAvalonAsk(appAtomRegistry, read)}
              />
            ) : card?.kind === "line" ? (
              // Missing and hidden read the same, on purpose: the host doesn't say which.
              <p className="text-sm text-muted-foreground">{unavailable}</p>
            ) : null}
          </AvalonReadProblem>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

/**
 * The answers to a question on Home. A tap answers it as the card's own would; the row leaves once
 * the host settles it. One the host refuses as settled or changed hides them and reads the list again.
 */
function AvalonWaitingAnswers(
  props: Pick<AvalonWaitingAskProps, "environmentId" | "item" | "onReread"> & {
    readonly target: AvalonWaitingAskTarget;
    readonly bar: AvalonCardBarView;
    readonly onTapped?: () => void;
  },
) {
  const m = useMessages();
  const { environmentId } = props;
  const gt = useGT();
  const canAct = useAtomValue(avalonClient.widgetAction.permissionAtom(environmentId));
  const post = useAtomCommand(avalonClient.widgetAction, { reportFailure: false });
  const actions = useRef<ReturnType<
    typeof createAvalonCardActions<AvalonWaitingAskTarget, string>
  > | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // Held for the row the refused tap saw: the host's next read of it clears this.
  const [behind, setBehind] = useState<AvalonWaitingItem | null>(null);
  const rereading = behind === props.item;
  const press = async (optionId: string) => {
    if (actions.current === null)
      actions.current = createAvalonCardActions<AvalonWaitingAskTarget, string>({
        newId: randomUUID,
        toInput: avalonWaitingAskInput,
        failureNotice: avalonChoiceFailureNotice,
        post: async (input) => {
          const result = await post({ environmentId, input });
          return AsyncResult.isFailure(result)
            ? { ok: false, cause: squashAtomCommandFailure(result) }
            : { ok: true };
        },
      });
    const outcome = await actions.current(props.target, optionId, () => {
      setPending(optionId);
      setProblem(null);
    });
    if (outcome.status === "ignored") return;
    props.onTapped?.();
    if (outcome.status === "failed") {
      setPending(null);
      if (outcome.behind === true) {
        setBehind(props.item);
        props.onReread();
      } else setProblem(outcome.notice.text);
    }
  };
  return (
    <>
      {rereading ? (
        <p role="alert" className="text-xs font-medium text-warning-foreground">
          {gt`Checking where this question stands…`}
        </p>
      ) : canAct ? (
        <AvalonCardBar
          bar={props.bar}
          pending={pending}
          size="xs-multiline"
          onPress={(id) => void press(id)}
        />
      ) : null}
      {problem === null || rereading ? null : (
        <p role="alert" className="text-xs font-medium text-destructive-foreground">
          {m(problem)}
        </p>
      )}
    </>
  );
}
