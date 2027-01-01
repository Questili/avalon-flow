import { useAtomValue } from "@effect/atom-react";
import {
  type AvalonCardBar as AvalonCardBarView,
  avalonQuestionBar,
} from "@t3tools/client-runtime/avalon/avalonCardBar";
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
  avalonWaitingAskInput,
  avalonWaitingAskView,
  type AvalonWaitingAskView,
} from "@t3tools/client-runtime/avalon/avalonWaitingAsk";
import { avalonWorkReadState } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  AvalonAskId,
  AvalonChatSummary,
  AvalonPersonId,
  AvalonWaitingItem,
  AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import { useGT, useMessages } from "gt-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useRef, useState } from "react";

import { Dialog, DialogPanel, DialogPopup } from "../components/ui/dialog";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useAvalonAskViewer } from "./AvalonAskBlocks";
import { AvalonCardBar } from "./AvalonCardBar";
import { AvalonCard } from "./AvalonCards";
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
  readonly ask?: AvalonWaitingAskView;
  /** The row as the host last sent it; a new one is a fresh read. */
  readonly item: AvalonWaitingItem;
  /** Who answers: the viewer, not always the row's person (a co-owner's owner-level ask). */
  readonly viewerPersonId: AvalonPersonId | null;
  readonly environmentId: EnvironmentId;
  /** The inbox's chats, to tell whether the ask's chat is someone's own; empty until read. */
  readonly chats: ReadonlyArray<AvalonChatSummary>;
  /** Reads Home again from the host. */
  readonly onReread: () => void;
  /** After any answer, Dismiss too: Home offers a dismissed one's Undo. */
  readonly onTapped?: (widgetId: AvalonWidgetId) => void;
}

interface ResolvedAvalonWaitingAskProps extends Omit<AvalonWaitingAskProps, "ask"> {
  readonly ask: AvalonWaitingAskView;
}

/** An open question on Home: an ask by its id, else the question as before. */
export function AvalonWaitingAsk(props: AvalonWaitingAskProps) {
  const ask = props.ask ?? avalonWaitingAskView(props.item);
  if (ask === null) return null;
  const resolved: ResolvedAvalonWaitingAskProps = { ...props, ask };
  const askId = props.item.askId;
  return askId === undefined ? (
    <AvalonWaitingQuestion {...resolved} />
  ) : (
    <AvalonWaitingOneAsk {...resolved} askId={askId} />
  );
}

/** The host's status for the ask, as one line. */
function AvalonWaitingAskFacts(props: { readonly ask: AvalonWaitingAskView }) {
  return props.ask.status === null ? null : (
    <p className="text-xs text-muted-foreground">{props.ask.status}</p>
  );
}

/** An ask on Home, short: its status, and the answers one tap gives; the row above it opens the rest. */
function AvalonWaitingOneAsk(
  props: ResolvedAvalonWaitingAskProps & { readonly askId: AvalonAskId },
) {
  const { environmentId, item } = props;
  const m = useMessages();
  const direct = avalonChatDirect(props.chats.find((chat) => chat.chatId === item.chatId));
  const read = avalonClient.askCard({ environmentId, input: { askId: props.askId } });
  const result = useAtomValue(read);
  const card = Option.getOrNull(AsyncResult.value(result));
  const viewer = useAvalonAskViewer(environmentId, props.viewerPersonId);
  if (card === null && AsyncResult.isFailure(result)) return <AvalonWaitingQuestion {...props} />;
  if (card?.kind === "line") return null;
  const widget = card?.ask.widget ?? null;
  const view = widget === null ? null : avalonAskWidgetView(widget, viewer);
  if (view !== null && view.kind !== "blocks") return <AvalonWaitingQuestion {...props} />;
  const bar =
    widget === null || view === null
      ? null
      : avalonHomeAskBar(widget, view, props.viewerPersonId, m);
  if (props.ask.status === null && bar === null) return null;
  return (
    <div
      ref={keepQuestionFocus}
      tabIndex={-1}
      className="flex flex-col gap-1.5 px-2 pb-2 outline-none"
    >
      <AvalonWaitingAskFacts ask={props.ask} />
      {bar === null || widget === null ? null : (
        <>
          {avalonAskSharedShown(direct, view?.mayTap === true) ? (
            <p className="text-xs text-muted-foreground">{m(AVALON_ASK_SHARED_COPY)}</p>
          ) : null}
          <AvalonWaitingAnswers
            {...props}
            target={widget}
            bar={bar}
            onTapped={(widgetId) => {
              appAtomRegistry.refresh(read);
              props.onTapped?.(widgetId);
            }}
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
  readonly onTapped?: (widgetId: AvalonWidgetId) => void;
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
              <AvalonCard
                widget={card.ask.widget}
                environmentId={props.environmentId}
                orgId={props.orgId}
                viewerPersonId={props.viewerPersonId}
                heldFor={null}
                direct={avalonChatDirect(
                  props.chats.find((chat) => chat.chatId === card.ask.chatId),
                )}
                onTapped={() => {
                  rereadAvalonAsk(appAtomRegistry, read);
                  props.onTapped?.(card.ask.widget.widgetId);
                }}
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

/** An agent's open question on Home: what it will do and when, its answers to tap here, and Dismiss. */
function AvalonWaitingQuestion(props: ResolvedAvalonWaitingAskProps) {
  const { ask } = props;
  const m = useMessages();
  return (
    <div
      ref={keepQuestionFocus}
      tabIndex={-1}
      className="flex flex-col gap-1.5 px-2 pb-2 outline-none"
    >
      <p className="text-xs text-muted-foreground">{ask.line}</p>
      <AvalonWaitingAskFacts ask={ask} />
      <AvalonWaitingAnswers
        {...props}
        target={ask.target}
        bar={avalonQuestionBar(
          ask.options.map(({ optionId: id, label }) => ({ id, label, kind: null })),
          true,
          m,
        )}
      />
    </div>
  );
}

/**
 * The answers to a question on Home. A tap answers it as the card's own would; the row leaves once
 * the host settles it. One the host refuses as settled or changed hides them and reads the list again.
 */
function AvalonWaitingAnswers(
  props: Pick<ResolvedAvalonWaitingAskProps, "environmentId" | "item" | "onReread"> & {
    readonly target: AvalonWaitingAskView["target"];
    readonly bar: AvalonCardBarView;
    readonly onTapped?: (widgetId: AvalonWidgetId) => void;
  },
) {
  const m = useMessages();
  const { environmentId } = props;
  const gt = useGT();
  const canAct = useAtomValue(avalonClient.widgetAction.permissionAtom(environmentId));
  const post = useAtomCommand(avalonClient.widgetAction, { reportFailure: false });
  const actions = useRef<ReturnType<
    typeof createAvalonCardActions<AvalonWaitingAskView["target"], string>
  > | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // Held for the row the refused tap saw: the host's next read of it clears this.
  const [behind, setBehind] = useState<AvalonWaitingItem | null>(null);
  const rereading = behind === props.item;
  const press = async (optionId: string) => {
    if (actions.current === null)
      actions.current = createAvalonCardActions<AvalonWaitingAskView["target"], string>({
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
    props.onTapped?.(props.target.widgetId);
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
          size="compact"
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
