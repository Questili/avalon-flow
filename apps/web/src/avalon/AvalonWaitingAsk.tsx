import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_CHOICE_DISMISS_COPY,
  avalonChoiceFailureNotice,
} from "@t3tools/client-runtime/avalon/avalonChoicePresentation";
import { createAvalonCardActions } from "@t3tools/client-runtime/avalon/avalonDeferralPresentation";
import {
  AVALON_ASK_SHARED_COPY,
  avalonAskSharedShown,
  avalonAskTapInput,
  avalonAskWidgetView,
  avalonChatDirect,
  type AvalonAskButtonView,
} from "@t3tools/client-runtime/avalon/avalonAskBlocks";
import {
  avalonWaitingAskInput,
  avalonWaitingAskView,
  type AvalonWaitingAskView,
} from "@t3tools/client-runtime/avalon/avalonWaitingAsk";
import { avalonWorkReadState } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AVALON_CHOICE_DISMISS_ACTION,
  type EnvironmentId,
  type AvalonAskId,
  type AvalonChatSummary,
  type AvalonPersonId,
  type AvalonWaitingItem,
  type AvalonWidget,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { useGT, useMessages } from "gt-react";
import { AsyncResult } from "effect/reactivity";
import { useRef, useState } from "react";

import { Button } from "../components/ui/button";
import { Dialog, DialogPanel, DialogPopup } from "../components/ui/dialog";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useAvalonAskViewer } from "./AvalonAskBlocks";
import { AvalonCard } from "./AvalonCards";
import { AvalonPendingLabel } from "./AvalonPendingLabel";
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
  readonly nowMs?: number;
  /** The row as the host last sent it; a new one is a fresh read. */
  readonly item: AvalonWaitingItem;
  /** Who answers: the viewer, not always the row's person (a co-owner's owner-level ask). */
  readonly viewerPersonId: AvalonPersonId | null;
  readonly environmentId: EnvironmentId;
  /** The inbox's chats, to tell whether the ask's chat is someone's own; empty until read. */
  readonly chats: ReadonlyArray<AvalonChatSummary>;
  /** Reads Home again from the host. */
  readonly onReread: () => void;
}

interface ResolvedAvalonWaitingAskProps extends Omit<AvalonWaitingAskProps, "ask" | "nowMs"> {
  readonly ask: AvalonWaitingAskView;
}

/** An open question on Home: an ask by its id, else the question as before. */
export function AvalonWaitingAsk(props: AvalonWaitingAskProps) {
  const ask =
    props.ask ?? (props.nowMs === undefined ? null : avalonWaitingAskView(props.item, props.nowMs));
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

/**
 * An ask on Home, short: its status and its main button, or every answer of a choice.
 * The row above it is the way to the whole card (its chat, or the card in place). The card is
 * read once by id, as its in-place line reads it.
 */
function AvalonWaitingOneAsk(
  props: ResolvedAvalonWaitingAskProps & { readonly askId: AvalonAskId },
) {
  const { environmentId, item } = props;
  const gt = useGT();
  const m = useMessages();
  const direct = avalonChatDirect(props.chats.find((chat) => chat.chatId === item.chatId));
  const read = avalonClient.askCard({ environmentId, input: { askId: props.askId } });
  const result = useAtomValue(read);
  const card = Option.getOrNull(AsyncResult.value(result));
  const viewer = useAvalonAskViewer(environmentId, props.viewerPersonId);
  const canAct = useAtomValue(avalonClient.widgetAction.permissionAtom(environmentId));
  const post = useAtomCommand(avalonClient.widgetAction, { reportFailure: false });
  const [pending, setPending] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [behind, setBehind] = useState<AvalonWaitingItem | null>(null);
  const rereading = behind === item;
  if (card === null && AsyncResult.isFailure(result)) return <AvalonWaitingQuestion {...props} />;
  if (card?.kind === "line") return null;
  const widget = card?.ask.widget ?? null;
  const view = widget === null ? null : avalonAskWidgetView(widget, viewer);
  if (view !== null && view.kind !== "blocks") return <AvalonWaitingQuestion {...props} />;
  const main =
    view === null || view.ask.length > 0
      ? null
      : (view.buttons.find((one) => one.main) ??
        view.buttons.find((one) => one.does === "answer") ??
        null);
  // A choice shows all its answers, so the first is never read as the only one.
  const shown =
    main === null || view === null
      ? []
      : main.does === "answer"
        ? view.buttons.filter((one) => one.does === "answer")
        : [main];
  const tap = async (button: AvalonAskButtonView) => {
    if (widget === null || view === null || pending !== null) return;
    const outcome = await createAvalonCardActions<AvalonWidget, string>({
      newId: randomUUID,
      toInput: (target, _buttonId, id) => avalonAskTapInput(target, view, button, {}, id),
      failureNotice: avalonChoiceFailureNotice,
      post: async (input) => {
        const posted = await post({ environmentId, input });
        return AsyncResult.isFailure(posted)
          ? { ok: false, cause: squashAtomCommandFailure(posted) }
          : { ok: true };
      },
    })(widget, button.id, () => {
      setPending(button.id);
      setProblem(null);
    });
    if (outcome.status === "ignored") return;
    setPending(null);
    appAtomRegistry.refresh(read);
    if (outcome.status !== "failed") return;
    if (outcome.behind === true) {
      setBehind(item);
      props.onReread();
    } else setProblem(outcome.notice.text);
  };
  const quiet = props.ask.status === null && problem === null && !rereading;
  if (quiet && (main === null || (main.line == null && !canAct))) return null;
  return (
    <div
      ref={keepQuestionFocus}
      tabIndex={-1}
      className="flex flex-col gap-1.5 px-2 pb-2 outline-none"
    >
      <AvalonWaitingAskFacts ask={props.ask} />
      {rereading ? (
        <p role="alert" className="text-xs font-medium text-warning-foreground">
          {gt`Checking where this question stands…`}
        </p>
      ) : widget === null ? null : (
        <div className="flex flex-col gap-1.5">
          {main?.line == null || !main.main ? null : (
            <p className="text-xs text-muted-foreground">{main.line}</p>
          )}
          {main === null || !canAct || !avalonAskSharedShown(direct, main.mayTap) ? null : (
            <p className="text-xs text-muted-foreground">{m(AVALON_ASK_SHARED_COPY)}</p>
          )}
          {main === null || !canAct ? null : (
            <div className="flex flex-wrap gap-1.5">
              {shown.map((button) => (
                <Button
                  key={button.id}
                  size="compact"
                  variant={button.main ? "default" : "outline"}
                  disabled={pending !== null || !button.mayTap}
                  aria-busy={pending === button.id}
                  onClick={() => void tap(button)}
                >
                  <AvalonPendingLabel pending={pending === button.id}>
                    {button.label}
                  </AvalonPendingLabel>
                </Button>
              ))}
            </div>
          )}
        </div>
      )}
      {problem === null || rereading ? null : (
        <p role="alert" className="text-xs font-medium text-destructive-foreground">
          {problem}
        </p>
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
              <AvalonCard
                widget={card.ask.widget}
                environmentId={props.environmentId}
                orgId={props.orgId}
                viewerPersonId={props.viewerPersonId}
                heldFor={null}
                direct={avalonChatDirect(
                  props.chats.find((chat) => chat.chatId === card.ask.chatId),
                )}
                onTapped={() => appAtomRegistry.refresh(read)}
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
 * An agent's open question on Home: what it will do and when, its answers to tap here,
 * and Dismiss. A tap answers it as the card's own would; the row leaves once the host settles it.
 * A tap the host refuses as settled or changed hides the answers and reads the list again.
 */
function AvalonWaitingQuestion(props: ResolvedAvalonWaitingAskProps) {
  const { ask, environmentId } = props;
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
    const outcome = await actions.current(ask.target, optionId, () => {
      setPending(optionId);
      setProblem(null);
    });
    if (outcome.status === "ignored") return;
    if (outcome.status === "failed") {
      setPending(null);
      if (outcome.behind === true) {
        setBehind(props.item);
        props.onReread();
      } else setProblem(outcome.notice.text);
    }
  };
  return (
    <div
      ref={keepQuestionFocus}
      tabIndex={-1}
      className="flex flex-col gap-1.5 px-2 pb-2 outline-none"
    >
      <p className="text-xs text-muted-foreground">{ask.line}</p>
      <AvalonWaitingAskFacts ask={ask} />
      {rereading ? (
        <p role="alert" className="text-xs font-medium text-warning-foreground">
          {gt`Checking where this question stands…`}
        </p>
      ) : canAct ? (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Answer">
          {ask.options.map((option) => (
            <Button
              key={option.optionId}
              size="compact"
              variant="outline"
              disabled={pending !== null}
              aria-label={option.isDefault ? `${option.label}, the default` : option.label}
              onClick={() => void press(option.optionId)}
            >
              <AvalonPendingLabel pending={pending === option.optionId}>
                {option.label}
              </AvalonPendingLabel>
            </Button>
          ))}
          <Button
            size="compact"
            variant="ghost"
            disabled={pending !== null}
            aria-label={AVALON_CHOICE_DISMISS_COPY.dismissName}
            onClick={() => void press(AVALON_CHOICE_DISMISS_ACTION)}
          >
            <AvalonPendingLabel pending={pending === AVALON_CHOICE_DISMISS_ACTION}>
              {AVALON_CHOICE_DISMISS_COPY.dismiss}
            </AvalonPendingLabel>
          </Button>
        </div>
      ) : null}
      {problem === null || rereading ? null : (
        <p role="alert" className="text-xs font-medium text-destructive-foreground">
          {problem}
        </p>
      )}
    </div>
  );
}
